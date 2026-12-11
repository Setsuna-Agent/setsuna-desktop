import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { RuntimeMcpServerInput } from '@setsuna-desktop/contracts';
import { mcpDeviceOAuthProvider } from './mcp-device-oauth-provider.js';
import { McpDeviceOAuthSession } from './mcp-device-oauth-session.js';
import type { McpAuthStatusResult, McpCredentialStore } from '../../../contracts/control.js';
import { errorMessage } from '../../shared.js';
import { McpOAuthCallbackServer } from './mcp-oauth-callback-server.js';
import {
  McpOAuthLoginRequiredError, oauthCredentialKeys, PendingMcpOAuthCredentials, previousGrantScope, readJsonCredential,
  type OAuthGrantTarget, type StoredOAuthTokens,
} from './mcp-oauth-credentials.js';
import { normalizedMcpTransport, type McpOAuthChallenge } from './mcp-transport-factory.js';

type SerializedResponse = {
  body: ArrayBuffer;
  headers: Array<[string, string]>;
  status: number;
  statusText: string;
};

type LoginOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  challenge?: McpOAuthChallenge;
};

type FetchImpl = (input: string | URL, init?: RequestInit) => Promise<Response>;

export { McpOAuthLoginRequiredError };

/** 按服务器管理安全 OAuth 状态、交互式登录及合并刷新。 */
export class McpOAuthCoordinator {
  private readonly logins = new Map<string, Promise<void>>();
  private readonly loginControllers = new Map<string, AbortController>();
  private readonly refreshes = new Map<string, Promise<SerializedResponse>>();
  private readonly errors = new Map<string, string>();
  private readonly device: McpDeviceOAuthSession;

  constructor(
    private readonly credentials: McpCredentialStore,
    private readonly openExternal: (url: string) => Promise<void>,
    private readonly now: () => number = Date.now,
    private readonly fetchImpl: FetchImpl = globalThis.fetch,
  ) { this.device = new McpDeviceOAuthSession(credentials, fetchImpl, now); }

  providerFor(server: RuntimeMcpServerInput): OAuthClientProvider {
    return new SecureMcpOAuthProvider({
      interactive: false,
      credentials: this.credentials,
      openExternal: this.openExternal,
      redirectUrl: 'http://127.0.0.1/oauth/callback',
      server,
      state: '',
      tolerateUnavailable: true,
    });
  }

  fetchFor(serverKey: string): FetchImpl {
    return async (input, init) => {
      if (!isRefreshRequest(init?.body)) return this.fetchImpl(input, init);
      let refresh = this.refreshes.get(serverKey);
      if (!refresh) {
        refresh = this.fetchImpl(input, init).then(serializeResponse).finally(() => {
          if (this.refreshes.get(serverKey) === refresh) this.refreshes.delete(serverKey);
        });
        this.refreshes.set(serverKey, refresh);
      }
      return deserializeResponse(await refresh);
    };
  }

  async shouldTryAnonymousConnection(server: RuntimeMcpServerInput): Promise<boolean> {
    return !server.oauthClientId && !server.oauthResource && !mcpDeviceOAuthProvider(server)
      && !this.logins.has(server.key)
      && !(await this.providerFor(server).tokens());
  }

  async login(server: RuntimeMcpServerInput, options: LoginOptions = {}): Promise<void> {
    if (mcpDeviceOAuthProvider(server)) return this.device.login(server, options);
    const existing = this.logins.get(server.key);
    if (existing) return existing;
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    this.loginControllers.set(server.key, controller);
    const login = this.performLogin(server, { ...options, signal }).finally(() => {
      if (this.logins.get(server.key) === login) this.logins.delete(server.key);
      if (this.loginControllers.get(server.key) === controller) this.loginControllers.delete(server.key);
    });
    this.logins.set(server.key, login);
    return login;
  }

  async logout(server: RuntimeMcpServerInput): Promise<void> {
    if (mcpDeviceOAuthProvider(server)) return this.device.logout(server);
    this.loginControllers.get(server.key)?.abort(new Error(`MCP OAuth login for '${server.key}' was cancelled by logout.`));
    // Drain any credential writes before permanently removing this login.
    await this.logins.get(server.key)?.catch(() => undefined);
    const keys = oauthCredentialKeys(server);
    await Promise.allSettled([
      this.credentials.delete(keys.tokens),
      this.credentials.delete(keys.client),
      this.credentials.delete(keys.verifier),
      this.credentials.delete(keys.discovery),
    ]);
    this.errors.delete(server.key);
  }

  async shutdown(): Promise<void> {
    await this.device.shutdown();
    for (const controller of this.loginControllers.values()) {
      controller.abort(new Error('MCP OAuth runtime is shutting down.'));
    }
    await Promise.allSettled(this.logins.values());
    this.loginControllers.clear();
  }

  async authStatus(server: RuntimeMcpServerInput): Promise<McpAuthStatusResult> {
    if (normalizedMcpTransport(server) !== 'streamableHttp') return { status: 'unsupported' };
    if (mcpDeviceOAuthProvider(server)) return this.device.status(server);
    if (this.logins.has(server.key)) return { status: 'oAuthLoggingIn' };
    const error = this.errors.get(server.key);
    if (error) return { status: 'oAuthError', error };
    try {
      const stored = await readJsonCredential<StoredOAuthTokens>(this.credentials, oauthCredentialKeys(server).tokens, true);
      // URL-only servers may register OAuth clients dynamically. Leave discovery
      // to the connection flow instead of probing during status reads.
      if (!stored) return { status: server.oauthClientId || server.oauthResource ? 'notLoggedIn' : 'unknown' };
      const expiresIn = stored.tokens.expires_in;
      const savedAt = Date.parse(stored.savedAt);
      if (typeof expiresIn === 'number' && Number.isFinite(savedAt) && savedAt + expiresIn * 1000 <= this.now()) {
        return { status: 'oAuthExpired' };
      }
      return { status: 'oAuth' };
    } catch (statusError) {
      return { status: 'oAuthError', error: errorMessage(statusError) };
    }
  }

  recordAuthError(serverKey: string, error: unknown): void {
    this.errors.set(serverKey, errorMessage(error));
  }

  deviceFetchFor(server: RuntimeMcpServerInput): FetchImpl { return this.device.fetchFor(server); }

  clearAuthError(serverKey: string): void {
    this.device.clearError(serverKey);
    this.errors.delete(serverKey);
  }

  private async performLogin(server: RuntimeMcpServerInput, options: LoginOptions): Promise<void> {
    const status = await this.credentials.status();
    if (!status.available) {
      throw new Error(`Secure credential storage is unavailable (backend: ${status.backend}).`);
    }
    const callback = new McpOAuthCallbackServer();
    const redirectUrl = await callback.start();
    const pending = options.challenge?.error === 'insufficient_scope' ? new PendingMcpOAuthCredentials(this.credentials) : undefined;
    const provider = new SecureMcpOAuthProvider({
      interactive: true,
      credentials: pending ?? this.credentials,
      previousCredentials: pending && this.credentials,
      openExternal: this.openExternal,
      redirectUrl,
      server,
      state: callback.state,
      tolerateUnavailable: false,
    });
    const fetch = this.fetchFor(server.key);
    // Closing the login request must also cancel discovery and token exchange;
    // otherwise runtime shutdown can wait indefinitely while retaining its database lease.
    const fetchFn: FetchImpl = (input, init) => {
      options.signal?.throwIfAborted();
      return fetch(input, {
        ...init,
        signal: options.signal && init?.signal
          ? AbortSignal.any([options.signal, init.signal])
          : options.signal ?? init?.signal,
      });
    };
    try {
      const callbackPromise = callback.wait(options.signal, options.timeoutMs);
      void callbackPromise.catch(() => undefined);
      const authOptions = {
        serverUrl: requiredServerUrl(server),
        scope: options.challenge?.scope,
        resourceMetadataUrl: options.challenge?.resourceMetadataUrl,
        fetchFn,
      };
      const result = await auth(provider, authOptions);
      if (result === 'REDIRECT') {
        const { code } = await callbackPromise;
        const completed = await auth(provider, { ...authOptions, authorizationCode: code });
        if (completed !== 'AUTHORIZED') throw new Error('MCP OAuth authorization did not complete.');
      }
      await pending?.commit(server, options.signal);
      this.errors.delete(server.key);
    } catch (error) {
      // Cancellation is an operation outcome, not a persisted authentication failure.
      if (options.signal?.aborted) this.errors.delete(server.key);
      else this.errors.set(server.key, errorMessage(error));
      throw error;
    } finally {
      await callback.close().catch(() => undefined);
    }
  }
}

class SecureMcpOAuthProvider implements OAuthClientProvider {
  private readonly keys: ReturnType<typeof oauthCredentialKeys>;
  private authorization?: { grant: OAuthGrantTarget; scope?: string };
  private requestedResource?: string | null;

  constructor(private readonly options: {
    interactive: boolean;
    credentials: McpCredentialStore;
    previousCredentials?: McpCredentialStore;
    openExternal: (url: string) => Promise<void>;
    redirectUrl: string;
    server: RuntimeMcpServerInput;
    state: string;
    tolerateUnavailable: boolean;
  }) {
    this.keys = oauthCredentialKeys(options.server);
  }

  get redirectUrl(): string {
    return this.options.redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      redirect_uris: [this.options.redirectUrl],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'Setsuna Desktop',
      software_id: 'dev.setsuna.desktop',
      software_version: '0.1.0',
    };
  }

  state(): string {
    return this.options.state;
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    if (this.options.server.oauthClientId) return { client_id: this.options.server.oauthClientId };
    return readJsonCredential<OAuthClientInformationMixed>(this.options.credentials, this.keys.client, this.options.tolerateUnavailable);
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): Promise<void> {
    return this.options.credentials.set(this.keys.client, JSON.stringify(clientInformation));
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    // Refresh grants cannot add scopes. Keep the old tokens usable until new consent succeeds.
    if (this.options.previousCredentials) return undefined;
    return (await readJsonCredential<StoredOAuthTokens>(this.options.credentials, this.keys.tokens, this.options.tolerateUnavailable))?.tokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    let grant = this.authorization?.grant;
    let scope = tokens.scope ?? this.authorization?.scope;
    if (!this.authorization && this.requestedResource !== undefined) {
      const client = await this.clientInformation();
      if (client) {
        grant = { clientId: client.client_id, resource: this.requestedResource };
        scope ??= await previousGrantScope(this.options.credentials, this.options.server, tokens.issuer, grant, true);
      }
    }
    const stored: StoredOAuthTokens = {
      savedAt: new Date().toISOString(),
      tokens: { ...tokens, ...(scope ? { scope } : {}) },
      grant,
    };
    return this.options.credentials.set(this.keys.tokens, JSON.stringify(stored));
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    if (!this.options.interactive) throw new McpOAuthLoginRequiredError(this.options.server.key);
    const params = authorizationUrl.searchParams;
    const grant = { clientId: params.get('client_id'), resource: params.get('resource') };
    if (this.options.previousCredentials) {
      const issuer = (await this.discoveryState())?.authorizationServerUrl;
      const previous = await previousGrantScope(this.options.previousCredentials, this.options.server, issuer, grant);
      if (previous) {
        const scopes = new Set([previous, params.get('scope') ?? ''].join(' ').split(/\s+/u).filter(Boolean));
        params.set('scope', [...scopes].join(' '));
      }
    }
    const scope = params.get('scope') ?? undefined;
    if (scope?.split(/\s+/u).includes('offline_access')) {
      // The SDK generated prompt before we restored the previous scopes.
      const prompts = new Set(params.getAll('prompt').flatMap((value) => value.split(/\s+/u)).filter(Boolean));
      prompts.delete('none'); // An interactive consent request cannot also use a silent login.
      prompts.add('consent');
      params.set('prompt', [...prompts].join(' '));
    }
    this.authorization = { grant, scope };
    await this.options.openExternal(authorizationUrl.toString());
  }

  saveCodeVerifier(codeVerifier: string): Promise<void> {
    return this.options.credentials.set(this.keys.verifier, codeVerifier);
  }

  async codeVerifier(): Promise<string> {
    const verifier = await this.options.credentials.get(this.keys.verifier);
    if (!verifier) throw new Error('MCP OAuth PKCE verifier is missing.');
    return verifier;
  }

  async validateResourceURL(_serverUrl: string | URL, resource?: string): Promise<URL | undefined> {
    const configured = this.options.server.oauthResource?.trim();
    const selected = configured || resource;
    if (!selected) {
      this.requestedResource = null;
      return undefined;
    }
    const url = new URL(selected);
    if (url.username || url.password || url.hash || !isSecureOAuthUrl(url)) {
      throw new Error('MCP OAuth resource must be HTTPS or a loopback HTTP URL without credentials or fragments.');
    }
    this.requestedResource = url.href;
    return url;
  }

  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    const keys = scope === 'all'
      ? [this.keys.client, this.keys.tokens, this.keys.verifier, this.keys.discovery]
      : [this.keys[scope]];
    await Promise.allSettled(keys.map((key) => this.options.credentials.delete(key)));
  }

  saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
    return this.options.credentials.set(this.keys.discovery, JSON.stringify(state));
  }

  discoveryState(): Promise<OAuthDiscoveryState | undefined> {
    return readJsonCredential<OAuthDiscoveryState>(this.options.credentials, this.keys.discovery, this.options.tolerateUnavailable);
  }
}

function requiredServerUrl(server: RuntimeMcpServerInput): URL {
  const raw = server.url?.trim();
  if (!raw) throw new Error(`HTTP MCP server '${server.key}' requires a URL for OAuth.`);
  const url = new URL(raw);
  if (!isSecureOAuthUrl(url)) throw new Error('MCP OAuth requires HTTPS or a loopback HTTP server URL.');
  return url;
}

function isSecureOAuthUrl(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === '::1' || hostname.toLowerCase() === 'localhost';
}

function isRefreshRequest(body: BodyInit | null | undefined): boolean {
  if (body instanceof URLSearchParams) return body.get('grant_type') === 'refresh_token';
  return typeof body === 'string' && new URLSearchParams(body).get('grant_type') === 'refresh_token';
}

async function serializeResponse(response: Response): Promise<SerializedResponse> {
  const headers: Array<[string, string]> = [];
  response.headers.forEach((value, name) => headers.push([name, value]));
  return {
    body: await response.arrayBuffer(),
    headers,
    status: response.status,
    statusText: response.statusText,
  };
}

function deserializeResponse(response: SerializedResponse): Response {
  return new Response(response.body.slice(0), {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}
