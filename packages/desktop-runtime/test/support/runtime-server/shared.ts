import { createServer, type IncomingMessage } from 'node:http';



export type RuntimeEventStream = {
  readContains(needle: string, options?: { timeoutMs?: number }): Promise<boolean>;
  close(): Promise<void>;
};

export type AppServerStreamNotification = {
  id?: string | number | null;
  method?: string;
  params?: Record<string, any>;
};

export function persistentPtyScript(label: string): string {
  return [
    'process.stdin.setEncoding("utf8");',
    'process.stdout.write(`tty:${process.stdin.isTTY === true}\\n`);',
    `process.stdout.write(${JSON.stringify(`ready:${label}\n`)});`,
    'process.on("SIGHUP", () => process.exit(0));',
    'process.on("SIGTERM", () => process.exit(0));',
    'process.on("SIGINT", () => process.exit(0));',
    'setInterval(() => {}, 1000);',
  ].join('\n');
}

export function persistentOutputScript(label: string): string {
  return [
    `process.stdout.write(${JSON.stringify(`ready:${label}\n`)});`,
    'process.on("SIGTERM", () => process.exit(143));',
    'process.on("SIGINT", () => process.exit(130));',
    'setInterval(() => {}, 1000);',
  ].join('\n');
}

type CaptureToolCall = { name: string; arguments: Record<string, unknown>; content?: string };
type CaptureText = { content: string; finishReason: 'tool_calls' | 'stop' };

export function createReviewCaptureServer(reply: string) {
  return createOpenAiCaptureServer(body => {
    const tools = (body.tools as { function: { name: string } }[] | undefined)?.map(tool => tool.function.name);
    if (tools?.includes('spawn_agent') && !tools.includes('resume_agent')) {
      return { name: 'spawn_agent', arguments: { prompt: 'I will delegate the diff inspection and verify each finding.' } };
    }
    return reply;
  });
}

export async function createOpenAiCaptureServer(
  reply: string | ((body: Record<string, unknown>) => string | CaptureToolCall | CaptureText) = 'Captured.',
  beforeFinish?: (body: Record<string, unknown>) => Promise<void>,
): Promise<{
  baseUrl: string;
  nextBody: Promise<Record<string, unknown>>;
  requestHeaders: IncomingMessage['headers'][];
  close(): Promise<void>;
}> {
  const requestHeaders: IncomingMessage['headers'][] = [];
  let resolveBody: (body: Record<string, unknown>) => void = () => undefined;
  let rejectBody: (error: unknown) => void = () => undefined;
  const nextBody = new Promise<Record<string, unknown>>((resolve, reject) => {
    resolveBody = resolve;
    rejectBody = reject;
  });
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST') {
        response.writeHead(404);
        response.end();
        return;
      }
      requestHeaders.push(request.headers);
      const body = JSON.parse(await readRequestText(request)) as Record<string, unknown>;
      resolveBody(body);
      const value = typeof reply === 'function' ? reply(body) : reply;
      const result = typeof value === 'string' ? { content: value, finishReason: 'stop' } : value;
      const delta = 'name' in result ? {
        content: result.content,
        tool_calls: [{ index: 0, id: 'capture_call', type: 'function', function: { name: result.name, arguments: JSON.stringify(result.arguments) } }],
      } : { content: result.content };
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      if (value) response.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      await beforeFinish?.(body);
      const finish_reason = 'finishReason' in result ? result.finishReason : 'tool_calls';
      response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason }] })}\n\n`);
      response.write('data: [DONE]\n\n');
      response.end();
    } catch (error) {
      rejectBody(error);
      response.writeHead(500);
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address for capture server');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    nextBody,
    requestHeaders,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export async function createDelayedOpenAiCaptureServer(): Promise<{
  baseUrl: string;
  nextBody: Promise<Record<string, unknown>>;
  release(): void;
  close(): Promise<void>;
}> {
  let resolveBody: (body: Record<string, unknown>) => void = () => undefined;
  let rejectBody: (error: unknown) => void = () => undefined;
  let releaseResponse: () => void = () => undefined;
  const nextBody = new Promise<Record<string, unknown>>((resolve, reject) => {
    resolveBody = resolve;
    rejectBody = reject;
  });
  const released = new Promise<void>((resolve) => {
    releaseResponse = resolve;
  });
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST') {
        response.writeHead(404);
        response.end();
        return;
      }
      resolveBody(JSON.parse(await readRequestText(request)) as Record<string, unknown>);
      await released;
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Released.' } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      response.write('data: [DONE]\n\n');
      response.end();
    } catch (error) {
      rejectBody(error);
      response.writeHead(500);
      response.end(error instanceof Error ? error.message : String(error));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected TCP address for delayed capture server');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    nextBody,
    release: releaseResponse,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

export async function readRequestText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
