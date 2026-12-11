import type { OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { RuntimeMcpServerInput } from '@setsuna-desktop/contracts';
import { createHash } from 'node:crypto';
import type { McpCredentialStore } from '../../../contracts/control.js';

export type OAuthGrantTarget = { clientId: string | null; resource: string | null };
export type StoredOAuthTokens = { savedAt: string; tokens: OAuthTokens; grant?: OAuthGrantTarget };

export class McpOAuthLoginRequiredError extends Error {
  constructor(readonly serverKey: string) {
    super(`MCP server '${serverKey}' requires OAuth login.`);
  }
}

export function oauthCredentialKeys(server: RuntimeMcpServerInput) {
  const identity = createHash('sha256').update(`${server.key}\0${server.url ?? ''}`).digest('hex');
  const prefix = `mcp.oauth.${identity}`;
  return {
    client: `${prefix}.client`,
    tokens: `${prefix}.tokens`,
    verifier: `${prefix}.verifier`,
    discovery: `${prefix}.discovery`,
  } as const;
}

export async function readJsonCredential<T>(
  credentials: McpCredentialStore,
  key: string,
  tolerateUnavailable: boolean,
): Promise<T | undefined> {
  try {
    const value = await credentials.get(key);
    return value ? JSON.parse(value) as T : undefined;
  } catch (error) {
    if (tolerateUnavailable) return undefined;
    throw error;
  }
}

export async function previousGrantScope(
  credentials: McpCredentialStore,
  server: RuntimeMcpServerInput,
  issuer: string | undefined,
  target: OAuthGrantTarget,
  afterRefresh = false,
): Promise<string | undefined> {
  const keys = oauthCredentialKeys(server);
  const stored = await readJsonCredential<StoredOAuthTokens>(credentials, keys.tokens, false);
  if (!issuer || !target.clientId || stored?.tokens.issuer !== issuer || !stored.tokens.scope) return undefined;
  if (stored.grant) {
    return stored.grant.clientId === target.clientId && stored.grant.resource === target.resource
      ? stored.tokens.scope : undefined;
  }

  // 0.6.2 did not store the actual target. Discovery cannot distinguish a historical resource
  // override. Only an accepted refresh binds the old grant to the current client and resource.
  if (!afterRefresh || server.oauthResource?.trim()) return undefined;
  const [client, discovery] = await Promise.all([
    readJsonCredential<OAuthClientInformationMixed>(credentials, keys.client, false),
    readJsonCredential<OAuthDiscoveryState>(credentials, keys.discovery, false),
  ]);
  const resource = discovery?.resourceMetadata?.resource;
  if (client?.issuer !== issuer || client.client_id !== target.clientId || discovery?.authorizationServerUrl !== issuer
    || !resource || !URL.canParse(resource) || new URL(resource).href !== target.resource) return undefined;
  return stored.tokens.scope;
}

/** The SDK can invalidate all credentials and register again while a user is granting new scopes. */
export class PendingMcpOAuthCredentials implements McpCredentialStore {
  private readonly changes = new Map<string, string | undefined>();

  constructor(private readonly persisted: McpCredentialStore) {}

  status() { return this.persisted.status(); }

  async get(key: string): Promise<string | undefined> {
    return this.changes.has(key) ? this.changes.get(key) : this.persisted.get(key);
  }

  async set(key: string, value: string): Promise<void> { this.changes.set(key, value); }
  async delete(key: string): Promise<void> { this.changes.set(key, undefined); }

  async commit(server: RuntimeMcpServerInput, signal?: AbortSignal): Promise<void> {
    const keys = oauthCredentialKeys(server);
    const originals = new Map<string, string | undefined>();
    try {
      // The verifier belongs only to this completed exchange. Publish its dependencies before the tokens.
      for (const key of [keys.discovery, keys.client, keys.tokens]) {
        signal?.throwIfAborted();
        if (!this.changes.has(key)) continue;
        originals.set(key, await this.persisted.get(key));
        await this.write(key, this.changes.get(key));
      }
      signal?.throwIfAborted();
    } catch (error) {
      await Promise.allSettled([...originals].map(([key, value]) => this.write(key, value)));
      throw error;
    }
  }

  private write(key: string, value: string | undefined): Promise<void> {
    return value === undefined ? this.persisted.delete(key) : this.persisted.set(key, value);
  }
}
