import { createHash } from 'node:crypto';
import { extractWWWAuthenticateParams } from '@modelcontextprotocol/sdk/client/auth.js';
import { mcpDeviceOAuthProvider } from './mcp-device-oauth-provider.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { RuntimeMcpServerInput } from '@setsuna-desktop/contracts';
import type { McpNetworkEnvironment } from '../../../contracts/control.js';
import type { McpOAuthCoordinator } from './mcp-oauth-coordinator.js';
import { McpOAuthLoginRequiredError } from './mcp-oauth-credentials.js';

const DEFAULT_TIMEOUT_MS = 120_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 30 * 60 * 1000;

const RESERVED_HTTP_HEADERS = new Set([
  'accept',
  'content-type',
  'last-event-id',
  'mcp-protocol-version',
  'mcp-session-id',
]);

export type ManagedMcpTransport = StdioClientTransport | StreamableHTTPClientTransport;
export type McpOAuthChallenge = ReturnType<typeof extractWWWAuthenticateParams>;
export type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

export async function createMcpTransport(
  server: RuntimeMcpServerInput,
  oauth: McpOAuthCoordinator,
  fetchImpl: FetchImpl,
  resolveNetworkEnvironment: () => Promise<McpNetworkEnvironment>,
  useOAuth: boolean,
  onAuthRequired: (challenge: McpOAuthChallenge) => void,
): Promise<ManagedMcpTransport> {
  if (normalizedMcpTransport(server) === 'stdio') {
    const command = server.command?.trim();
    if (!command) throw new Error(`stdio MCP server '${server.key}' requires a command.`);
    const networkEnvironment = await resolveNetworkEnvironment();
    return new StdioClientTransport({
      command,
      args: server.args ?? [],
      cwd: server.cwd?.trim() || undefined,
      env: stdioTransportEnvironment(command, server.env, networkEnvironment),
      stderr: 'pipe',
    });
  }

  const rawUrl = server.url?.trim();
  if (!rawUrl) throw new Error(`HTTP MCP server '${server.key}' requires a URL.`);
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`HTTP MCP server '${server.key}' must use http or https.`);
  }
  const headers = resolvedMcpHttpHeaders(server);
  const hasAuthorization = Object.keys(headers).some((name) => name.toLowerCase() === 'authorization');
  const oauthEnabled = useOAuth && !hasAuthorization;
  const deviceProvider = oauthEnabled && mcpDeviceOAuthProvider(server);
  const send = !oauthEnabled ? fetchImpl : deviceProvider ? oauth.deviceFetchFor(server) : oauth.fetchFor(server.key);
  const authProvider = oauthEnabled && !deviceProvider ? oauth.providerFor(server) : undefined;
  return new StreamableHTTPClientTransport(url, {
    requestInit: { headers },
    fetch: async (input, init) => {
      const response = await send(input, init);
      // The SDK keeps the HTTP status but discards Retry-After. Keep it on this request's own error.
      if (response.status === 429 && init?.method === 'POST' && String(input) === url.href) {
        const header = response.headers.get('Retry-After')?.trim();
        if (header) {
          const delay = /^\d+$/u.test(header) ? Number(header) : (Date.parse(header) - Date.now()) / 1000;
          if (Number.isFinite(delay) && delay > 0) {
            await response.body?.cancel().catch(() => undefined);
            throw Object.assign(new StreamableHTTPError(429, 'Too many requests'), { retryAfterSeconds: Math.ceil(delay) });
          }
        }
      }
      // Capture the MCP endpoint's challenge before the SDK handles OAuth discovery.
      if (!hasAuthorization && (response.status === 401 || response.status === 403) && init?.method === 'POST' && String(input) === url.href) {
        const challenge = extractWWWAuthenticateParams(response);
        if (response.status === 401 || challenge.error === 'insufficient_scope') onAuthRequired(challenge);
        if (authProvider && response.status === 403 && challenge.error === 'insufficient_scope') {
          // Refresh cannot grant another scope. Keep the current grant usable until the user gives consent.
          await response.body?.cancel().catch(() => undefined);
          throw new McpOAuthLoginRequiredError(server.key);
        }
      }
      return response;
    },
    authProvider,
    reconnectionOptions: {
      initialReconnectionDelay: 500,
      maxReconnectionDelay: 10_000,
      reconnectionDelayGrowFactor: 1.8,
      maxRetries: 5,
    },
  });
}

export function stdioTransportEnvironment(
  command: string,
  configuredEnvironment: Record<string, string> | undefined,
  networkEnvironment: McpNetworkEnvironment = {},
): Record<string, string> {
  const environment = { ...getDefaultEnvironment() };
  for (const [key, value] of Object.entries(networkEnvironment)) {
    if (value === null) delete environment[key];
    else environment[key] = value;
  }
  // Per-server MCP values are the most specific layer and intentionally win.
  Object.assign(environment, configuredEnvironment ?? {});
  const electronRunAsNode = process.env.ELECTRON_RUN_AS_NODE;
  if (
    electronRunAsNode !== undefined
    && configuredEnvironment?.ELECTRON_RUN_AS_NODE === undefined
    && sameExecutable(command, process.execPath)
  ) {
    // Packaged stdio servers reuse Electron in Node mode instead of launching the desktop UI.
    environment.ELECTRON_RUN_AS_NODE = electronRunAsNode;
  }
  return environment;
}

export function resolvedMcpHttpHeaders(server: RuntimeMcpServerInput): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(server.headers ?? {})) {
    if (name.toLowerCase() === 'authorization' && !value.trim()) continue;
    if (!RESERVED_HTTP_HEADERS.has(name.toLowerCase())) headers[name] = value;
  }
  for (const [name, envVar] of Object.entries(server.envHttpHeaders ?? {})) {
    if (RESERVED_HTTP_HEADERS.has(name.toLowerCase())) continue;
    const value = process.env[envVar];
    if (value?.trim()) headers[name] = value;
  }
  const bearerTokenEnvVar = server.bearerTokenEnvVar?.trim();
  // A credential entered in MCP settings takes precedence over a bundle's env reference.
  const hasAuthorization = Object.entries(headers).some(([name, value]) => name.toLowerCase() === 'authorization' && value.trim());
  if (bearerTokenEnvVar && !hasAuthorization) {
    const value = process.env[bearerTokenEnvVar];
    // Registered providers can sign in without the optional token referenced by imported bundles.
    if (!value?.trim() && mcpDeviceOAuthProvider(server)) return headers;
    if (value === undefined) throw new Error(`Environment variable ${bearerTokenEnvVar} for MCP server '${server.key}' is not set`);
    if (!value.trim()) throw new Error(`Environment variable ${bearerTokenEnvVar} for MCP server '${server.key}' is empty`);
    headers.Authorization = `Bearer ${value}`;
  }
  return headers;
}

export function normalizedMcpTransport(server: RuntimeMcpServerInput): 'stdio' | 'streamableHttp' {
  if (server.transport === 'stdio' || server.transport === 'streamableHttp') return server.transport;
  return server.command ? 'stdio' : 'streamableHttp';
}

export function connectionFingerprint(server: RuntimeMcpServerInput): string {
  // In-memory cache identity for detecting configuration changes, never a stored password verifier.
  const connectionConfig = {
    transport: normalizedMcpTransport(server),
    command: server.command?.trim(),
    args: server.args ?? [],
    cwd: server.cwd?.trim(),
    url: server.url?.trim(),
    env: server.env ?? {},
    headers: normalizedMcpTransport(server) === 'streamableHttp' ? resolvedMcpHttpHeaders(server) : {},
    timeoutMs: timeoutMilliseconds(server.timeoutMs),
    startupTimeoutMs: timeoutMilliseconds(server.startupTimeoutMs),
    toolTimeoutMs: timeoutMilliseconds(server.toolTimeoutMs),
    oauthClientId: server.oauthClientId,
    oauthResource: server.oauthResource,
  };
  return createHash('sha256').update(stableJson(connectionConfig)).digest('hex');
}

export function timeoutMilliseconds(value: number | undefined): number {
  const timeout = typeof value === 'number' && Number.isFinite(value) ? value : DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(timeout)));
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function sameExecutable(left: string, right: string): boolean {
  const normalizedLeft = left.trim();
  const normalizedRight = right.trim();
  return process.platform === 'win32'
    ? normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
    : normalizedLeft === normalizedRight;
}
