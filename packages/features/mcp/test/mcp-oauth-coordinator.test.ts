import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { FeatureOperationCancelledError } from '@setsuna-desktop/feature-core/status';
import { describe, expect, it, vi } from 'vitest';
import { McpOAuthCoordinator, McpOAuthLoginRequiredError } from '../src/runtime/adapters/sdk/mcp-oauth-coordinator.js';
import { SdkMcpConnectionManager } from '../src/runtime/adapters/sdk/sdk-mcp-connection-manager.js';
import { SdkMcpProtocolAdapter } from '../src/runtime/adapters/sdk/sdk-mcp-protocol-adapter.js';
import { McpControlService } from '../src/runtime/mcp-control-service.js';
import { InMemoryMcpHost, InMemoryMcpStore } from './support/in-memory-mcp-host.js';


function createCoordinator(
  host: InMemoryMcpHost,
  now: () => number = Date.now,
  fetchImpl: (input: string | URL, init?: RequestInit) => Promise<Response> = globalThis.fetch,
): McpOAuthCoordinator {
  return new McpOAuthCoordinator(host, (url) => host.openExternal(url), now, fetchImpl);
}

function createManager(host: InMemoryMcpHost, fetchImpl?: typeof globalThis.fetch): SdkMcpConnectionManager {
  return new SdkMcpConnectionManager({
    credentials: host,
    openExternal: (url) => host.openExternal(url),
    fetchImpl,
  });
}

describe('McpOAuthCoordinator', () => {
  it('connects to public HTTP MCP and saves its tools without starting OAuth', async () => {
    const fixture = await createOAuthServer({ requireAuthorization: false });
    const host = new InMemoryMcpHost();
    const manager = createManager(host);
    const store = new InMemoryMcpStore([{ key: 'docs', transport: 'streamableHttp', url: `${fixture.baseUrl}/mcp` }]);
    const control = new McpControlService(store, new SdkMcpProtocolAdapter(manager));

    try {
      await expect(control.authStatus('docs')).resolves.toEqual({ status: 'unknown' });
      expect(fixture.requests).toEqual([]);
      await control.login('docs');
      await expect(control.listServers({ includeAuthStatus: true })).resolves.toMatchObject({
        servers: [{ key: 'docs', authStatus: 'unsupported', tools: [{ name: 'search_docs' }] }],
      });
      expect(new Set(fixture.requests)).toEqual(new Set(['/mcp']));
      expect(host.openedUrls).toEqual([]);
    } finally {
      await manager.shutdown();
      await fixture.close();
    }
  });

  it.each([404, 403])('reports HTTP %s without a login challenge or exposing the endpoint body', async (status) => {
    const host = new InMemoryMcpHost();
    const fetch = vi.fn(async () => new Response('<!DOCTYPE html><title>Denied</title>', {
      status, headers: { 'WWW-Authenticate': 'Bearer error="access_denied"' },
    }));
    const manager = createManager(host, fetch);
    try {
      await expect(manager.login({ key: 'docs', url: 'https://example.com/mcp' }))
        .rejects.toMatchObject({ message: `MCP connection failed (HTTP ${status}).` });
      expect(fetch).toHaveBeenCalledOnce();
      expect(host.openedUrls).toEqual([]);
    } finally {
      await manager.shutdown();
    }
  });

  it.each([undefined, 'docs:read'])('can authorize a publicly listed tool on reconnect (required scope %s)', async (requiredScope) => {
    const fixture = await createOAuthServer({ requireAuthorization: 'tools/call', requiredScope });
    const host = new AutoCallbackNativeBridge();
    const manager = createManager(host);
    const server = { key: 'docs', url: `${fixture.baseUrl}/mcp` };
    const context = { scopeId: 'thread:docs' };
    try {
      await manager.login(server);
      await expect(manager.callTool(server, 'search_docs', {}, context)).rejects.toThrow();
      expect(host.openedUrls).toHaveLength(0);
      await expect(manager.authStatus(server)).resolves.toMatchObject({ status: 'notLoggedIn' });

      await manager.login(server);
      expect(host.openedUrls).toHaveLength(1);
      if (requiredScope) expect(new URL(host.openedUrls[0]!).searchParams.get('scope')).toBe(requiredScope);
      await expect(manager.callTool(server, 'search_docs', {}, context)).resolves.toMatchObject({
        content: [{ type: 'text', text: 'Private document' }], isError: false,
      });
    } finally {
      await manager.shutdown();
      await fixture.close();
    }
  });

  it('requests consent for a protected tool without trying to refresh away the existing grant', async () => {
    const fixture = await createOAuthServer({
      requireAuthorization: 'tools/call', requiredScope: 'docs:write',
      supportedScopes: ['docs:read', 'offline_access'], authorizationPrompt: 'select_account',
    });
    const host = new AutoCallbackNativeBridge();
    const server = { key: 'docs', url: `${fixture.baseUrl}/mcp` };
    const context = { scopeId: 'thread:docs' };
    const coordinator = createCoordinator(host, Date.now, async (input, init) => {
      if (String(input) === `${fixture.baseUrl}/token` && new URLSearchParams(String(init?.body)).get('grant_type') === 'refresh_token') {
        return Response.json({ access_token: 'read-only', token_type: 'Bearer' });
      }
      return fetch(input, init);
    });
    const manager = createManager(host);
    try {
      const oldGrant = await saveLegacyReadGrant(coordinator, host, server, 'docs:read offline_access');
      // An ordinary refresh confirms the legacy token's client and resource. The returned scope is omitted.
      await coordinator.login(server);
      const provider = coordinator.providerFor(server);
      await expect(manager.listTools(server, context)).resolves.toMatchObject([{ name: 'search_docs' }]);
      await expect(manager.callTool(server, 'search_docs', {}, context)).rejects.toThrow();
      expect(host.openedUrls).toHaveLength(0);
      await expect(provider.tokens()).resolves.toMatchObject(oldGrant);

      vi.spyOn(host, 'openExternal').mockRejectedValueOnce(new Error('User closed authorization.'));
      await expect(manager.login(server)).rejects.toThrow('User closed authorization.');
      await expect(provider.tokens()).resolves.toMatchObject(oldGrant);
      await manager.login(server);
      const params = new URL(host.openedUrls[0]!).searchParams;
      expect(params.get('scope')).toBe('docs:read offline_access docs:write');
      expect(params.get('prompt')).toBe('select_account consent');
      // The token endpoint omits unchanged scopes. A later step-up must retain both.
      await expect(provider.tokens()).resolves.toMatchObject({ scope: 'docs:read offline_access docs:write' });
      await expect(manager.callTool(server, 'search_docs', {}, context)).resolves.toMatchObject({
        content: [{ type: 'text', text: 'Private document' }], isError: false,
      });
    } finally {
      await coordinator.shutdown();
      await manager.shutdown();
      await fixture.close();
    }
  });

  it.each(['invalid_grant', 'invalid_client'])('retains an existing grant after a rejected consent exchange (%s)', async (error) => {
    const fixture = await createOAuthServer({ supportedScopes: ['docs:read'] });
    const server = { key: 'docs', url: `${fixture.baseUrl}/mcp` };
    const host = new AutoCallbackNativeBridge();
    let rejectExchange = false;
    let rejected = false;
    const coordinator = createCoordinator(host, Date.now, async (input, init) => {
      if (rejectExchange && String(input) === `${fixture.baseUrl}/token`) {
        rejected = true;
        return Response.json({ error }, { status: 400 });
      }
      return fetch(input, init);
    });
    try {
      await coordinator.login(server);
      const provider = coordinator.providerFor(server);
      const oldGrant = await provider.tokens();
      const oldClient = await provider.clientInformation();
      const oldDiscovery = await provider.discoveryState?.();
      const options = { challenge: { error: 'insufficient_scope', scope: 'docs:write' } };
      rejectExchange = true;
      await expect(coordinator.login(server, options)).rejects.toThrow();
      expect(rejected).toBe(true);
      await expect(provider.tokens()).resolves.toEqual(oldGrant);
      await expect(provider.clientInformation()).resolves.toEqual(oldClient);
      await expect(provider.discoveryState?.()).resolves.toEqual(oldDiscovery);

      rejectExchange = false;
      await coordinator.login(server, options);
      await expect(provider.tokens()).resolves.toMatchObject({ scope: 'docs:read docs:write', access_token: 'access-token' });
    } finally {
      await coordinator.shutdown();
      await fixture.close();
    }
  });

  it.each([
    { name: 'client changed', original: {}, patch: { oauthClientId: 'another-client' }, oldScope: 'docs:read' },
    { name: 'resource changed', original: {}, patch: { oauthResource: 'https://example.invalid/another-resource' }, oldScope: 'docs:read' },
    { name: 'resource override removed', original: { oauthResource: 'https://example.invalid/another-resource' }, patch: {}, oldScope: 'docs:read' },
    { name: 'old token omitted its scope', original: {}, patch: {}, oldScope: undefined },
  ])('does not add an unproven legacy scope when $name', async ({ original, patch, oldScope }) => {
    const fixture = await createOAuthServer({ supportedScopes: ['docs:read'] });
    const server = { key: 'docs', url: `${fixture.baseUrl}/mcp` };
    const host = new AutoCallbackNativeBridge();
    const coordinator = createCoordinator(host);
    try {
      await saveLegacyReadGrant(coordinator, host, { ...server, ...original }, oldScope);
      const updated = { ...server, ...patch };
      await coordinator.login(updated, { challenge: { error: 'insufficient_scope', scope: 'docs:write' } });
      expect(new URL(host.openedUrls[0]!).searchParams.get('scope')).toBe('docs:write');
      await expect(coordinator.providerFor(updated).tokens()).resolves.toMatchObject({ scope: 'docs:write' });
    } finally {
      await coordinator.shutdown();
      await fixture.close();
    }
  });

  it('reports authentication failures but does not retain a cancelled retry as an auth error', async () => {
    const oauthServer = await createOAuthServer();
    const host = new InMemoryMcpHost();
    const open = vi.spyOn(host, 'openExternal').mockRejectedValueOnce(new Error('Unable to open authorization.'));
    const coordinator = createCoordinator(host);
    const server = { key: 'docs', url: `${oauthServer.baseUrl}/mcp`, oauthClientId: 'fixture-client' };
    try {
      await expect(coordinator.login(server)).rejects.toThrow('Unable to open authorization.');
      await expect(coordinator.authStatus(server)).resolves.toEqual({
        status: 'oAuthError', error: 'Unable to open authorization.',
      });
      const controller = new AbortController();
      const cancelled = new FeatureOperationCancelledError();
      const login = coordinator.login(server, { signal: controller.signal });
      const rejected = expect(login).rejects.toBe(cancelled);
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
      controller.abort(cancelled);
      await rejected;
      await expect(coordinator.authStatus(server)).resolves.toEqual({ status: 'notLoggedIn' });
    } finally {
      await coordinator.shutdown();
      await oauthServer.close();
      open.mockRestore();
    }
  });

  it('keeps token configuration failures out of OAuth and permits OAuth after removing the reference', async () => {
    const oauthServer = await createOAuthServer();
    const nativeBridge = new AutoCallbackNativeBridge();
    const manager = createManager(nativeBridge);
    const server = {
      key: 'docs', transport: 'streamableHttp' as const, url: `${oauthServer.baseUrl}/mcp`,
      oauthClientId: 'setsuna-test-client', bearerTokenEnvVar: 'SETSUNA_TEST_MISSING_MCP_TOKEN',
    };
    vi.stubEnv(server.bearerTokenEnvVar, undefined);
    try {
      await expect(manager.authStatus(server)).resolves.toMatchObject({ status: 'configurationError' });
      await expect(manager.login(server)).rejects.toThrow('SETSUNA_TEST_MISSING_MCP_TOKEN');
      expect(nativeBridge.openedUrls).toEqual([]);
      const withToken = { ...server, headers: { authorization: 'Bearer access-token' } };
      await expect(manager.authStatus(withToken)).resolves.toEqual({ status: 'bearerToken' });
      await expect(manager.login(withToken)).rejects.toThrow('configured token credentials');
      expect(nativeBridge.openedUrls).toEqual([]);
      const withOAuth = { ...server, bearerTokenEnvVar: '' };
      await manager.login(withOAuth);
      await expect(manager.authStatus(withOAuth)).resolves.toEqual({ status: 'oAuth' });
      await expect(manager.listTools(withOAuth, { scopeId: 'thread:switch-auth' })).resolves.toMatchObject([{ name: 'search_docs' }]);
    } finally {
      vi.unstubAllEnvs();
      await manager.shutdown();
      await oauthServer.close();
    }
  });

  it('opens the system authorization URL, validates callback state, and persists tokens', async () => {
    const oauthServer = await createOAuthServer();
    const nativeBridge = new AutoCallbackNativeBridge();
    const coordinator = createCoordinator(nativeBridge);
    const server = {
      key: 'docs',
      transport: 'streamableHttp' as const,
      url: `${oauthServer.baseUrl}/mcp`,
      oauthClientId: 'setsuna-test-client',
    };

    try {
      await coordinator.login(server);
      expect(nativeBridge.openedUrls).toHaveLength(1);
      await expect(coordinator.authStatus(server)).resolves.toEqual({ status: 'oAuth' });
      await expect(coordinator.providerFor(server).tokens()).resolves.toMatchObject({ access_token: 'access-token' });

      await coordinator.logout(server);
      await expect(coordinator.authStatus(server)).resolves.toEqual({ status: 'notLoggedIn' });
    } finally {
      await oauthServer.close();
    }
  });

  it('does not open a browser during a normal non-interactive connection', async () => {
    const provider = createCoordinator(new InMemoryMcpHost()).providerFor({
      key: 'docs',
      transport: 'streamableHttp',
      url: 'https://example.com/mcp',
    });

    await expect(provider.redirectToAuthorization(new URL('https://example.com/authorize')))
      .rejects.toBeInstanceOf(McpOAuthLoginRequiredError);
  });

  it.each([
    { requireAuthorization: true as const, requiredScope: undefined },
    { requireAuthorization: 'tools/list' as const, requiredScope: 'docs:list' },
  ])('authorizes a URL-only server during anonymous discovery ($requireAuthorization)', async (options) => {
    const oauthServer = await createOAuthServer(options);
    const nativeBridge = new AutoCallbackNativeBridge();
    const manager = createManager(nativeBridge);
    const server = {
      key: 'docs',
      transport: 'streamableHttp' as const,
      url: `${oauthServer.baseUrl}/mcp`,
    };

    try {
      await expect(manager.authStatus(server)).resolves.toEqual({ status: 'unknown' });
      await expect(manager.authStatus({ key: 'local', command: 'node' })).resolves.toEqual({ status: 'unsupported' });
      expect(oauthServer.requests).toEqual([]);
      expect(nativeBridge.openedUrls).toEqual([]);
      await manager.login(server);
      expect(oauthServer.registrations).toEqual([expect.objectContaining({
        client_name: 'Setsuna Desktop',
        token_endpoint_auth_method: 'none',
        redirect_uris: [expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/u)],
      })]);
      const authorization = new URL(nativeBridge.openedUrls[0]).searchParams;
      expect(authorization.get('client_id')).toBe('setsuna-dynamic-client');
      if (options.requiredScope) {
        expect(authorization.get('scope')).toBe(options.requiredScope);
        expect(oauthServer.requests).toContain('/docs/resource-metadata');
      }
      await expect(manager.listTools(server, { scopeId: 'thread:test' })).resolves.toMatchObject([
        { name: 'search_docs' },
      ]);
      await expect(manager.authStatus(server)).resolves.toEqual({ status: 'oAuth' });
      await manager.logout(server);
      await expect(manager.authStatus(server)).resolves.toEqual({ status: 'unknown' });
    } finally {
      await manager.shutdown();
      await oauthServer.close();
    }
  });

  it('coalesces concurrent refresh token requests', async () => {
    let refreshCount = 0;
    let releaseResponse!: () => void;
    const responseGate = new Promise<void>((resolve) => { releaseResponse = resolve; });
    const server = createServer(async (_request, response) => {
      refreshCount += 1;
      await responseGate;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ access_token: 'refreshed', token_type: 'Bearer' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected OAuth refresh test address.');
    let routedFetchCount = 0;
    const fetchFn = createCoordinator(
      new InMemoryMcpHost(),
      Date.now,
      async (input, init) => {
        routedFetchCount += 1;
        return fetch(input, init);
      },
    ).fetchFor('docs');
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'refresh' });

    const responses = Promise.all([
      fetchFn(`http://127.0.0.1:${address.port}/token`, { body, method: 'POST' }),
      fetchFn(`http://127.0.0.1:${address.port}/token`, { body, method: 'POST' }),
    ]);
    try {
      await expect.poll(() => refreshCount).toBe(1);
      releaseResponse();
      const [first, second] = await responses;
      await expect(first.json()).resolves.toMatchObject({ access_token: 'refreshed' });
      await expect(second.json()).resolves.toMatchObject({ access_token: 'refreshed' });
      expect(refreshCount).toBe(1);
      expect(routedFetchCount).toBe(1);
    } finally {
      releaseResponse();
      await responses.catch(() => undefined);
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
});

class AutoCallbackNativeBridge extends InMemoryMcpHost {
  override async openExternal(url: string): Promise<void> {
    await super.openExternal(url);
    const authorizationUrl = new URL(url);
    const redirectUri = authorizationUrl.searchParams.get('redirect_uri');
    const state = authorizationUrl.searchParams.get('state');
    if (!redirectUri || !state) throw new Error('OAuth authorization URL is missing callback parameters.');
    const callback = new URL(redirectUri);
    callback.searchParams.set('code', 'authorization-code');
    callback.searchParams.set('state', state);
    queueMicrotask(() => { void fetch(callback); });
  }
}

async function saveLegacyReadGrant(
  coordinator: McpOAuthCoordinator,
  host: InMemoryMcpHost,
  server: { key: string; url: string },
  scope: string | undefined,
) {
  // Keep real discovery and registration credentials, then restore the token record as 0.6.2 wrote it.
  await coordinator.login(server);
  host.openedUrls.length = 0;
  const id = createHash('sha256').update(`${server.key}\0${server.url}`).digest('hex');
  const tokens = {
    access_token: 'read-only', refresh_token: 'refresh-read', token_type: 'Bearer',
    issuer: new URL(server.url).origin, ...(scope ? { scope } : {}),
  };
  await host.set(`mcp.oauth.${id}.tokens`, JSON.stringify({ savedAt: new Date().toISOString(), tokens }));
  return tokens;
}

async function createOAuthServer({ requireAuthorization = true, requiredScope, supportedScopes = ['mcp:tools'], authorizationPrompt }: {
  requireAuthorization?: boolean | 'tools/call' | 'tools/list';
  requiredScope?: string;
  supportedScopes?: string[];
  authorizationPrompt?: string;
} = {}) {
  let baseUrl = '';
  const requests: string[] = [];
  const registrations: Record<string, unknown>[] = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', baseUrl || 'http://127.0.0.1');
    requests.push(url.pathname);
    if (url.pathname === '/mcp') {
      const message: { id?: string | number; method?: string; params?: { protocolVersion?: string } } =
        request.method === 'POST' ? JSON.parse(await requestText(request)) : {};
      if ((requireAuthorization === true || requireAuthorization === message.method) && request.headers.authorization !== 'Bearer access-token') {
        response.writeHead(requiredScope ? 403 : 401, {
          'WWW-Authenticate': requiredScope
            ? `Bearer error="insufficient_scope", scope="${requiredScope}", resource_metadata="${baseUrl}/docs/resource-metadata"`
            : `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp"`,
        });
        response.end();
        return;
      }
      if (request.method === 'GET') {
        response.writeHead(405);
        response.end();
        return;
      }
      if (request.method === 'DELETE') {
        response.writeHead(200);
        response.end();
        return;
      }
      if (message.method === 'tools/call') {
        json(response, { jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: 'Private document' }] } });
        return;
      }
      if (message.method === 'notifications/initialized') {
        response.writeHead(202);
        response.end();
        return;
      }
      json(response, {
        jsonrpc: '2.0',
        id: message.id,
        result: message.method === 'initialize'
          ? {
              protocolVersion: message.params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: 'oauth-test', version: '1.0.0' },
            }
          : { tools: [{ name: 'search_docs', inputSchema: { type: 'object' } }] },
      });
      return;
    }
    if (url.pathname === '/docs/resource-metadata' || url.pathname === '/.well-known/oauth-protected-resource/mcp'
      || url.pathname === '/.well-known/oauth-protected-resource') {
      json(response, {
        resource: `${baseUrl}/mcp`,
        authorization_servers: [baseUrl],
        scopes_supported: supportedScopes,
      });
      return;
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      json(response, {
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/authorize${authorizationPrompt ? `?prompt=${authorizationPrompt}` : ''}`,
        token_endpoint: `${baseUrl}/token`,
        registration_endpoint: `${baseUrl}/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
      return;
    }
    if (url.pathname === '/register' && request.method === 'POST') {
      const metadata = JSON.parse(await requestText(request)) as Record<string, unknown>;
      registrations.push(metadata);
      json(response, { ...metadata, client_id: 'setsuna-dynamic-client' }, 201);
      return;
    }
    if (url.pathname === '/token' && request.method === 'POST') {
      const body = new URLSearchParams(await requestText(request));
      if (body.get('grant_type') !== 'authorization_code' || body.get('code') !== 'authorization-code' || !body.get('code_verifier')) {
        json(response, { error: 'invalid_grant' }, 400);
        return;
      }
      json(response, {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
      });
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected OAuth test address.');
  baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    requests,
    registrations,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function json(response: import('node:http').ServerResponse, body: unknown, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function requestText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}
