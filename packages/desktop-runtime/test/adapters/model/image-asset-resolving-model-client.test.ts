import type { ModelRequest, ModelStreamEvent, RuntimeMessage } from '@setsuna-desktop/contracts';
import type { ModelProviderRuntimeConfig } from '@setsuna-desktop/feature-model-provider/contracts';
import { PiModelClient } from '../../../../features/model-provider/src/runtime/pi-model-client.js';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { ImageAssetResolvingModelClient } from '../../../src/adapters/model/image-asset-resolving-model-client.js';
import type { ModelClient } from '../../../src/ports/model-client.js';
import { bindProviderMetadataToSemanticMessage } from '../../../src/utils/runtime-message-semantic-fingerprint.js';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const IMAGE_INPUT_FALLBACK_NOTICE = '图片视觉检查未能完成：模型供应商拒绝了图片输入。本轮将跳过视觉检查，并基于其余文本和工具结果继续。\n\n';

describe('image asset resolving model client', () => {
  it('never retries a checkpoint without its image evidence after image input rejection', async () => {
    const stream = vi.fn(async function* (): AsyncGenerator<ModelStreamEvent> {
      yield await Promise.reject<ModelStreamEvent>(new Error('Image input is not supported'));
    });
    const compactConversation = vi.fn<NonNullable<ModelClient['compactConversation']>>(async () => { throw new Error('Image input is not supported'); });
    const client = new ImageAssetResolvingModelClient({ stream, compactConversation }, { read: vi.fn() });
    const request = { ...imageRequest(ONE_PIXEL_PNG), usageContext: { source: 'compaction' as const, threadId: 'thread', turnId: 'turn' } };
    await expect(client.stream(request).next()).rejects.toThrow('Image input is not supported');
    await expect(client.compactConversation(request)).rejects.toThrow('Image input is not supported');
    expect(stream).toHaveBeenCalledOnce();
    expect(compactConversation).toHaveBeenCalledOnce();
  });

  it('applies saved compression changes to the next request including managed tool images', async () => {
    const data = await largePng();
    // A one-level change to a single blue channel can disappear in the lossy wire copy.
    const toolData = await sharp(data).composite([{
      input: Buffer.from([87, 154, 204, 255]), raw: { width: 1, height: 1, channels: 4 }, left: 0, top: 0,
    }]).png({ compressionLevel: 0 }).toBuffer();
    const inner = new CapturingModelClient();
    const getImageCompression = vi.fn<() => Promise<'high' | 'original'>>()
      .mockResolvedValueOnce('high').mockResolvedValueOnce('original').mockResolvedValueOnce('high');
    const client = new ImageAssetResolvingModelClient(inner, {
      read: async () => ({ name: 'screen.png', type: 'image/png', data: toolData }),
    }, { getImageCompression });
    const request = imageRequest(data);
    request.messages.push({
      ...request.messages[0]!, id: 'tool-result', role: 'tool', toolCallId: 'view', toolName: 'view_image',
      attachments: [{ id: 'managed-image', source: 'generated', assetId: 'screen', name: 'screen.png',
        type: 'image/png', size: toolData.length, modelVisible: true }],
    });
    const before = structuredClone(request);
    for (const type of ['image/webp', 'image/png', 'image/webp']) {
      for await (const _event of client.stream(request)) { /* Consume. */ }
      const [user, tool] = inner.request!.messages;
      for (const message of [user!, tool!]) {
        expect(message.attachments?.[0]?.type).toBe(type);
        if (type === 'image/png') {
          const original = message.role === 'tool' ? toolData : data;
          expect(message.attachments?.[0]).toMatchObject({ url: `data:image/png;base64,${original.toString('base64')}` });
        }
      }
    }
    expect(getImageCompression).toHaveBeenCalledTimes(3);
    expect(request).toEqual(before);
  });

  it('keeps the first request as a stable prefix when a tool rereads its image, including during compaction', async () => {
    const data = await largePng();
    const inner = new CapturingModelClient();
    const compactConversation = vi.fn<NonNullable<ModelClient['compactConversation']>>(async () => ({ kind: 'unsupported' }));
    const read = async () => ({ name: 'screen.png', type: 'image/png', data });
    const client = new ImageAssetResolvingModelClient({ stream: inner.stream.bind(inner), compactConversation }, { read });
    const request = imageRequest(data);
    for await (const _event of client.stream(request)) { /* Consume the initial user request. */ }
    const firstMessages = structuredClone(inner.request!.messages);
    const toolOutput = JSON.stringify({ width: 256, height: 128 });
    const metadata = { createdAt: request.messages[0]!.createdAt, status: 'complete' as const };
    request.messages.push({
      ...metadata, id: 'calls', role: 'assistant', content: '', toolCalls: [
        { id: 'view', name: 'view_image', arguments: '{"path":"screen.png"}' },
        { id: 'list', name: 'list_files', arguments: '{}' },
      ],
    }, {
      ...metadata, id: 'tool-result', role: 'tool', toolCallId: 'view', toolName: 'view_image',
      content: toolOutput, attachments: [{
        id: 'tool-image', source: 'generated', assetId: 'screen', name: 'screen.png',
        type: 'image/png', size: data.length, modelVisible: true,
      }],
    }, {
      ...metadata, id: 'files', role: 'tool', toolCallId: 'list', toolName: 'list_files', content: '["screen.png"]',
    });
    const before = structuredClone(request);

    for await (const _event of client.stream(request)) { /* Consume. */ }
    await client.compactConversation(request);

    expect(request).toEqual(before);
    for (const sent of [inner.request!, compactConversation.mock.calls[0]![0]]) {
      expect(sent.messages.slice(0, firstMessages.length)).toEqual(firstMessages);
      const [user, , tool, files, note] = sent.messages;
      expect(user?.attachments).toEqual([expect.objectContaining({ id: 'user-image', type: 'image/webp' })]);
      expect(user?.content).toContain('#1');
      expect(tool).toMatchObject({ toolCallId: 'view', content: toolOutput });
      expect(tool?.attachments).toBeUndefined();
      expect(files?.toolCallId).toBe('list');
      expect(note).toMatchObject({ visibility: 'model', content: expect.stringContaining('see #1') });
    }
  });

  it('sends a folded legacy data URL on its own and deduplicates its canonical copy', async () => {
    const original = imageRequest(await largePng());
    const attachment = original.messages[0]!.attachments![0]!;
    if (!('url' in attachment) || !attachment.url) throw new Error('Expected inline image');
    const encoded = attachment.url.slice(attachment.url.indexOf(',') + 1);
    const folded = { ...attachment, type: 'IMAGE/PNG', url: 'data:IMAGE/PNG;BASE64,' + encoded.match(/.{1,76}/gu)!.join('\r\n') };
    for (const compression of ['high', 'original'] as const) {
      const inner = new CapturingModelClient();
      const client = new ImageAssetResolvingModelClient(inner, { read: vi.fn() }, { getImageCompression: async () => compression });
      const message = { ...original.messages[0]!, attachments: [folded] };
      for await (const _event of client.stream({ ...original, messages: [message] })) { /* Consume. */ }
      const first = inner.request!.messages[0]!.attachments!;
      expect(first).toEqual([expect.objectContaining(compression === 'original'
        ? { url: attachment.url } : { type: 'image/webp' })]);
      for await (const _event of client.stream({ ...original, messages: [{ ...message, attachments: [folded, attachment] }] })) { /* Consume. */ }
      expect(inner.request!.messages[0]!.attachments).toEqual(first);
    }
  });

  it('reuses a retained image after standalone compaction and still sends it if exact replay is unavailable', async () => {
    const original = imageRequest(await largePng());
    const transport = standaloneImageProvider(original.model);
    const checkpoint = await transport.compact(original.messages);
    const a = original.messages[0]!.attachments![0]!;
    const b = imageRequest(ONE_PIXEL_PNG).messages[0]!.attachments![0]!;
    const compare = { ...original.messages[0]!, id: 'compare', attachments: [a, b, b] };

    const exact = await transport.sample([checkpoint, compare]);
    expect(exact.filter((part) => part.type === 'input_image').map((part) => part.image_url))
      .toEqual([expect.stringContaining('data:image/webp;base64,'), b.url]);
    expect(exact.filter((part) => part.type === 'input_text').at(-1)?.text).toMatch(/see #1 .*#2, see #2/u);
    const portable = await transport.sample([checkpoint, compare], 'https://other.test/v1');
    expect(portable.filter((part) => part.type === 'input_image').map((part) => part.image_url)).toEqual([a.url, b.url]);

    // A legacy checkpoint has no original hashes, but its public PNG is an untranscoded original.
    const legacy = await transport.compact(original.messages, 'original');
    delete legacy.providerMetadata!.openAiResponsesCompaction!.imageReferences;
    const legacyParts = await transport.sample([legacy, compare]);
    expect(legacyParts.filter((part) => part.type === 'input_image').map((part) => part.image_url)).toEqual([a.url, b.url]);
  });

  it('keeps image numbers when repeated standalone compaction retains only text references to a tool image', async () => {
    const request = imageRequest(ONE_PIXEL_PNG);
    const transport = standaloneImageProvider(request.model);
    const user = request.messages[0]!;
    const toolCall = { id: 'view', name: 'view_image', arguments: '{}' };
    const checkpoint = await transport.compact([
      { ...user, id: 'call', role: 'assistant', attachments: undefined, content: '', toolCalls: [toolCall] },
      { ...user, id: 'result', role: 'tool', toolCallId: toolCall.id, toolName: toolCall.name },
      user,
    ]);
    const nextCheckpoint = await transport.compact([checkpoint]);
    const b = imageRequest(await largePng()).messages[0]!.attachments![0]!;
    const parts = await transport.sample([nextCheckpoint, { ...user, id: 'compare', attachments: [b, b] }]);
    expect(parts.filter((part) => part.type === 'input_image').map((part) => part.image_url)).toEqual([b.url]);
    const texts = parts.map((part) => part.text).filter(Boolean);
    expect(texts.some((value) => value?.includes('see #1'))).toBe(true);
    expect(texts.at(-1)).toMatch(/#2, see #2/u);
  });

  it('retries an explicit WebP format rejection with original images and remembers that provider', async () => {
    const data = await largePng();
    const requests: ModelRequest[] = [];
    const inner: ModelClient = {
      async *stream(request) {
        requests.push(request);
        if (request.messages[0]?.attachments?.at(-1)?.type === 'image/webp') {
          throw new Error('Unsupported image format: image/webp');
        }
        yield { type: 'text_delta', text: 'ok' };
      },
    };
    const client = new ImageAssetResolvingModelClient(inner, { read: vi.fn() });
    const request = imageRequest(data);
    const preview = await sharp(ONE_PIXEL_PNG).webp().toBuffer();
    const webp = { id: 'preview', name: 'preview.webp', type: 'image/webp', size: preview.length,
      url: `data:image/webp;base64,${preview.toString('base64')}` };
    request.messages[0]!.attachments!.unshift(webp, { ...webp, id: 'same-preview', url: webp.url.replace('base64,', 'base64, ') });
    for (let turn = 0; turn < 2; turn += 1) {
      for await (const _event of client.stream(request)) { /* Consume. */ }
    }
    expect(requests.map((item) => item.messages[0]?.attachments?.at(-1)?.type)).toEqual(['image/webp', 'image/png', 'image/png']);
    expect(requests[1]?.messages[0]?.attachments).toEqual([webp, request.messages[0]!.attachments!.at(-1)]);
    expect(requests[1]?.messages[0]?.content.match(/#\d+/gu)).toEqual(['#1', '#1', '#2']);
    expect(requests[2]?.messages).toEqual(requests[1]?.messages);
  });

  it('never retries an image-format error after the provider has emitted output', async () => {
    const stream = vi.fn(async function* () {
      yield { type: 'text_delta' as const, text: 'partial' };
      throw new Error('Unsupported image format: image/webp');
    });
    const client = new ImageAssetResolvingModelClient({ stream }, { read: vi.fn() });
    const iterator = client.stream(imageRequest(await largePng()));
    expect((await iterator.next()).value).toEqual({ type: 'text_delta', text: 'partial' });
    await expect(iterator.next()).rejects.toThrow('Unsupported image format');
    expect(stream).toHaveBeenCalledOnce();
  });

  it('hydrates visible managed images only in the provider request', async () => {
    const inner = new CapturingModelClient();
    const read = vi.fn(async () => ({ name: 'page.png', type: 'image/png', data: ONE_PIXEL_PNG }));
    const client = new ImageAssetResolvingModelClient(inner, { read });
    const request: ModelRequest = {
      model: 'vision-model',
      messages: [{
        id: 'tool_message',
        role: 'tool',
        toolCallId: 'call_view_image',
        toolName: 'view_image',
        content: 'Loaded page.png.',
        attachments: [
          {
            id: 'visible_image',
            assetId: 'asset_visible',
            source: 'generated',
            name: 'page.png',
            type: 'image/png',
            size: ONE_PIXEL_PNG.byteLength,
            modelVisible: true,
          },
          {
            id: 'display_only_image',
            assetId: 'asset_display_only',
            source: 'generated',
            name: 'generated.png',
            type: 'image/png',
            size: ONE_PIXEL_PNG.byteLength,
            modelVisible: false,
          },
        ],
        createdAt: '2026-07-18T00:00:00.000Z',
        status: 'complete',
      }],
    };

    for await (const _event of client.stream(request)) {
      // Drain the request so the async generator reaches the wrapped client.
    }

    expect(read).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledWith('asset_visible');
    expect(inner.request?.messages[0]?.attachments).toEqual([
      expect.objectContaining({
        id: 'visible_image',
        url: `data:image/png;base64,${ONE_PIXEL_PNG.toString('base64')}`,
      }),
      expect.objectContaining({
        id: 'display_only_image',
        assetId: 'asset_display_only',
        modelVisible: false,
      }),
    ]);
    expect(request.messages[0]?.attachments?.[0]).toEqual(expect.objectContaining({
      assetId: 'asset_visible',
      source: 'generated',
    }));
    expect(JSON.stringify(request)).not.toContain(ONE_PIXEL_PNG.toString('base64'));
  });

  it('retries a rejected image request and suppresses further images and notices in the same turn', async () => {
    const inner = new RejectFirstImageModelClient();
    const read = vi.fn(async () => ({ name: 'page.png', type: 'image/png', data: ONE_PIXEL_PNG }));
    const client = new ImageAssetResolvingModelClient(inner, { read });
    const request: ModelRequest = {
      model: 'vision-model',
      stepSnapshot: {
        threadId: 'thread_1',
        turnId: 'turn_1',
        threadLastSeq: 1,
        conversationMessageIds: ['tool_message'],
        messageIds: ['tool_message'],
        toolNames: ['view_image'],
        selectedSkills: [],
        mcpServerKeys: [],
        mcpServerCount: 0,
        permissionProfile: 'workspace-write',
        featureKeys: [],
        worldState: { threadMessageCount: 1, threadUpdatedAt: '2026-07-18T00:00:00.000Z' },
      },
      messages: [{
        id: 'tool_message',
        turnId: 'turn_1',
        role: 'tool',
        toolCallId: 'call_view_image',
        toolName: 'view_image',
        content: 'Loaded page.png.',
        attachments: [{
          id: 'visible_image',
          assetId: 'asset_visible',
          source: 'generated',
          name: 'page.png',
          type: 'image/png',
          size: ONE_PIXEL_PNG.byteLength,
          modelVisible: true,
        }],
        createdAt: '2026-07-18T00:00:00.000Z',
        status: 'complete',
      }],
    };

    const events = [];
    for await (const event of client.stream(request)) events.push(event);

    expect(events).toEqual([
      {
        type: 'text_delta',
        text: IMAGE_INPUT_FALLBACK_NOTICE,
      },
      { type: 'text_delta', text: 'continued without image' },
    ]);
    expect(inner.requests).toHaveLength(2);
    expect(JSON.stringify(inner.requests[0])).toContain('data:image/png;base64');
    expect(JSON.stringify(inner.requests[1])).not.toContain('data:image/png;base64');
    expect(inner.requests[1]?.messages).toContainEqual(expect.objectContaining({
      role: 'developer',
      visibility: 'model',
      content: expect.stringContaining('Do not mention, restate, translate, or repeat'),
    }));
    expect(JSON.stringify(request)).not.toContain(ONE_PIXEL_PNG.toString('base64'));

    const followUpRequest: ModelRequest = {
      ...request,
      messages: [
        ...request.messages,
        {
          id: 'fallback_assistant',
          turnId: 'turn_1',
          role: 'assistant',
          content: `${IMAGE_INPUT_FALLBACK_NOTICE}${IMAGE_INPUT_FALLBACK_NOTICE}continued without image`,
          createdAt: '2026-07-18T00:00:01.000Z',
          status: 'complete',
        },
        {
          id: 'new_tool_message',
          turnId: 'turn_1',
          role: 'tool',
          toolCallId: 'call_new_image',
          toolName: 'view_image',
          content: 'Loaded new.png.',
          attachments: [{
            id: 'new_visible_image',
            assetId: 'asset_new_visible',
            source: 'generated',
            name: 'new.png',
            type: 'image/png',
            size: ONE_PIXEL_PNG.byteLength,
            modelVisible: true,
          }],
          createdAt: '2026-07-18T00:00:02.000Z',
          status: 'complete',
        },
      ],
    };
    const followUpEvents = [];
    for await (const event of client.stream(followUpRequest)) followUpEvents.push(event);

    expect(followUpEvents).toEqual([{ type: 'text_delta', text: 'continued without image' }]);
    expect(inner.requests).toHaveLength(3);
    expect(JSON.stringify(inner.requests[2])).not.toContain('data:image/png;base64');
    expect(JSON.stringify(inner.requests[2])).not.toContain(IMAGE_INPUT_FALLBACK_NOTICE.trim());
    expect(inner.requests[2]?.messages.find((message) => message.id === 'new_tool_message')?.attachments).toBeUndefined();
    expect(inner.requests[2]?.messages).toContainEqual(expect.objectContaining({
      id: 'runtime_image_input_fallback',
      role: 'developer',
    }));
    expect(read).toHaveBeenCalledOnce();
  });

  it('strips historical notices while hydrating a new image in a later turn', async () => {
    const inner = new CapturingModelClient();
    const read = vi.fn(async (assetId: string) => ({ name: `${assetId}.png`, type: 'image/png', data: ONE_PIXEL_PNG }));
    const client = new ImageAssetResolvingModelClient(inner, { read });
    const imageAttachment = (id: string) => ({
      id,
      assetId: id,
      source: 'generated' as const,
      name: `${id}.png`,
      type: 'image/png',
      size: ONE_PIXEL_PNG.byteLength,
      modelVisible: true,
    });
    const request: ModelRequest = {
      model: 'vision-model',
      stepSnapshot: {
        threadId: 'thread_1',
        turnId: 'turn_2',
        threadLastSeq: 2,
        conversationMessageIds: ['old_tool_message', 'fallback_assistant', 'new_tool_message'],
        messageIds: ['old_tool_message', 'fallback_assistant', 'new_tool_message'],
        toolNames: ['view_image'],
        selectedSkills: [],
        mcpServerKeys: [],
        mcpServerCount: 0,
        permissionProfile: 'workspace-write',
        featureKeys: [],
        worldState: { threadMessageCount: 3, threadUpdatedAt: '2026-07-18T00:00:02.000Z' },
      },
      messages: [
        {
          id: 'old_tool_message',
          turnId: 'turn_1',
          role: 'tool',
          toolCallId: 'call_old_image',
          toolName: 'view_image',
          content: 'Loaded old.png.',
          attachments: [imageAttachment('old_image')],
          createdAt: '2026-07-18T00:00:00.000Z',
          status: 'complete',
        },
        {
          id: 'fallback_assistant',
          turnId: 'turn_1',
          role: 'assistant',
          content: `${IMAGE_INPUT_FALLBACK_NOTICE}${IMAGE_INPUT_FALLBACK_NOTICE}kept assistant evidence`,
          createdAt: '2026-07-18T00:00:01.000Z',
          status: 'complete',
        },
        {
          id: 'new_tool_message',
          turnId: 'turn_2',
          role: 'tool',
          toolCallId: 'call_new_image',
          toolName: 'view_image',
          content: 'Loaded new.png.',
          attachments: [imageAttachment('new_image')],
          createdAt: '2026-07-18T00:00:02.000Z',
          status: 'complete',
        },
      ],
    };

    for await (const _event of client.stream(request)) {
      // Drain the request so the async generator reaches the wrapped client.
    }

    expect(read).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledWith('new_image');
    expect(JSON.stringify(inner.request)).not.toContain(IMAGE_INPUT_FALLBACK_NOTICE.trim());
    expect(inner.request?.messages.find((message) => message.id === 'fallback_assistant')?.content).toBe('kept assistant evidence');
    expect(inner.request?.messages.find((message) => message.id === 'old_tool_message')?.attachments).toBeUndefined();
    expect(inner.request?.messages.find((message) => message.id === 'new_tool_message')?.attachments).toEqual([
      expect.objectContaining({
        id: 'new_image',
        url: expect.stringContaining('data:image/png;base64'),
      }),
    ]);
  });
});

function standaloneImageProvider(modelId: string) {
  const model = { id: 'model', code: modelId, name: 'Vision', enabled: true, maxOutputTokens: 8192,
    thinkingEnabled: false, supportsImages: true, thinkingEfforts: [] };
  const provider: ModelProviderRuntimeConfig = { id: 'provider', provider: 'openai-responses', name: 'Test',
    baseUrl: 'https://provider.test/v1', enabled: true, apiKey: 'test', activeModel: model, models: [model] };
  type Item = { type?: string; role?: string; content?: { type: string; text?: string; image_url?: string }[] };
  const samplingInputs: Item[][] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const { input } = JSON.parse(String(init?.body)) as { input: Item[] };
    if (input.at(-1)?.type === 'compaction_trigger') return Response.json({ error: { message: 'Unsupported compaction_trigger' } }, { status: 400 });
    if (String(url).endsWith('/compact')) return Response.json({ output: [
      ...input.filter((item) => item.role === 'user').map((item) => ({ ...item, type: 'message' })),
      { type: 'compaction', encrypted_content: 'opaque' },
    ] });
    samplingInputs.push(input);
    return new Response('event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","output":[]}}\n\n',
      { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const client = (compression: 'high' | 'original') => new ImageAssetResolvingModelClient(new PiModelClient({
    appVersion: 'test', dataDir: '', fetchForRoute: () => fetch, resolveProvider: async () => provider,
    readProviderState: async () => ({ providers: [] }), saveProviderState: async () => ({ providers: [] }),
    writeClipboardText: async () => {},
  }), { read: vi.fn() }, { getImageCompression: async () => compression });
  return {
    async compact(messages: RuntimeMessage[], compression: 'high' | 'original' = 'high'): Promise<RuntimeMessage> {
      provider.baseUrl = 'https://provider.test/v1';
      const result = await client(compression).compactConversation({ model: modelId, messages });
      if (result.kind !== 'native') throw new Error('Expected a native checkpoint');
      const checkpoint: RuntimeMessage = {
        id: 'checkpoint', role: 'user', content: 'Checkpoint', createdAt: messages[0]!.createdAt,
        contextCompaction: { compactedMessageCount: 1, compactedTokens: 1, originalMessageCount: 1,
          originalTokens: 10, keptRecentMessageCount: 0, maxContextTokensK: 16 },
      };
      checkpoint.providerMetadata = bindProviderMetadataToSemanticMessage(result.providerMetadata, checkpoint);
      return JSON.parse(JSON.stringify(checkpoint)) as RuntimeMessage;
    },
    async sample(messages: RuntimeMessage[], baseUrl = 'https://provider.test/v1') {
      provider.baseUrl = baseUrl;
      for await (const _event of client('original').stream({ model: modelId, messages })) { /* Consume the wire request. */ }
      return samplingInputs.at(-1)!.filter((item) => item.role === 'user').flatMap((item) => item.content ?? []);
    },
  };
}

async function largePng(): Promise<Buffer> {
  return sharp({ create: { width: 256, height: 128, channels: 4, background: '#579acd' } })
    .png({ compressionLevel: 0 }).toBuffer();
}

function imageRequest(data: Buffer): ModelRequest {
  return {
    providerId: 'provider', model: 'vision-model',
    messages: [{
      id: 'user', role: 'user', content: 'Keep all context and inspect the image.',
      createdAt: '2026-09-17T00:00:00Z', status: 'complete',
      attachments: [{
        id: 'user-image', name: 'screen.png', source: 'inline', type: 'image/png',
        size: data.length, url: `data:image/png;base64,${data.toString('base64')}`,
      }],
    }],
  };
}

class CapturingModelClient implements ModelClient {
  request?: ModelRequest;

  async *stream(request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    this.request = request;
    yield { type: 'text_delta', text: 'ok' };
  }
}

class RejectFirstImageModelClient implements ModelClient {
  readonly requests: ModelRequest[] = [];

  async *stream(request: ModelRequest): AsyncGenerator<ModelStreamEvent> {
    this.requests.push(request);
    if (this.requests.length === 1) {
      throw new Error("input new_sensitive, messages[79]'s content[1] image is sensitive, please check your input (1026)");
    }
    yield { type: 'text_delta', text: 'continued without image' };
  }
}
