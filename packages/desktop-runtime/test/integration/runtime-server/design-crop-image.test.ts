import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { createRuntimeServerTestHarness } from '../../support/runtime-server/harness.js';
import { readRequestText } from '../../support/runtime-server/shared.js';

type ProviderRequest = {
  tools?: { function: { name: string } }[];
  messages: { content?: string | { image_url?: { url: string } }[] }[];
};

it('delivers cropped screenshot pixels to the model and rejects foreign attachments and invalid rectangles', async () => {
  const harness = await createRuntimeServerTestHarness();
  const live = new AbortController();
  const observed: ProviderRequest[] = [];
  let ordinaryRequest: ProviderRequest | undefined;
  const region = { left: 0.5, top: 0, right: 1, bottom: 1 };
  const legacyId = 'legacy-reference';
  let attachmentId: string;
  let foreignId: string;
  let editor: Promise<unknown> | undefined;
  const provider = createServer(async (request, response) => {
    const body = JSON.parse(await readRequestText(request)) as ProviderRequest;
    const design = body.tools?.some((tool) => tool.function.name === 'design_edit');
    if (design) observed.push(body);
    else if (body.tools?.length) ordinaryRequest = body;
    const call = (id: string, args: unknown) => ({ tool_calls: [{ id, index: 0, type: 'function',
      function: { name: 'design_crop_image', arguments: JSON.stringify(args) } }] });
    let delta: ReturnType<typeof call> | { content: string } = { content: 'Done.' };
    if (design) {
      if (observed.length === 1) delta = call('crop', { attachmentId, region });
      else if (observed.length === 2) delta = call('outside', { attachmentId, region: { ...region, right: 1.1 } });
      else if (observed.length === 3) delta = call('foreign', { attachmentId: foreignId, region });
      else if (observed.length === 4) delta = call('legacy', { attachmentId: legacyId, region });
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.end('data: ' + JSON.stringify({ choices: [{ delta, finish_reason: 'tool_calls' in delta ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n');
  });

  const base = '/v1/features/design';
  const post = (path: string, body: unknown, signal?: AbortSignal) =>
    harness.runtimeFetch(path, { method: 'POST', body: JSON.stringify(body), signal });
  const send = (threadId: string, input: string, attachments: unknown[]) =>
    post(`/v1/threads/${threadId}/turns`, { input, attachments });
  try {
    await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
    const address = provider.address();
    if (!address || typeof address === 'string') throw new Error('Expected a provider port.');
    await harness.configureOpenAiProvider('screenshot-crop', `http://127.0.0.1:${address.port}/v1`, { supportsImages: true });
    await post('/v1/features/plugin-management/marketplace/openai-vision-recognition/install', {});
    const visionSettings = await harness.runtimeFetch('/v1/features/vision-recognition/settings');
    const configuredVision = await harness.runtimeFetch('/v1/features/vision-recognition/settings', {
      method: 'PATCH', body: JSON.stringify({ expectedRevision: visionSettings.revision,
        selection: { providerId: 'screenshot-crop', modelId: 'screenshot-crop-model' } }),
    });
    expect(configuredVision.health).toBe('ready');

    const row = [255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255];
    const screenshot = await sharp(Buffer.from([...row, ...row]), { raw: { width: 4, height: 2, channels: 3 } }).png().toBuffer();
    const upload = (name: string) => harness.runtimeFetch(`/v1/attachments?${new URLSearchParams({ name, type: 'image/png' })}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(screenshot),
    });
    const foreign = await upload('other.png');
    foreignId = foreign.assetId;
    const ordinary = await post('/v1/threads', { title: 'Separate conversation' });
    const first = await send(ordinary.id, 'Look at this screenshot.', [foreign]);
    await harness.waitForCompletedTurn(ordinary.id, first.turnId);
    expect(ordinaryRequest?.tools?.map((item) => item.function.name)).not.toContain('design_crop_image');

    const ref = { storageId: 'local', path: 'Screenshot.design.json' };
    await post(base + '/documents', { ...ref, parentPath: '.', name: ref.path });
    const { document } = await harness.runtimeFetch(base + '/documents?' + new URLSearchParams(ref));
    const owner = { ref, documentId: document.documentId };
    const { id: threadId } = await post(base + '/conversations', owner);
    const sessionId = randomUUID();
    const ready = await post(base + '/tasks', { ...owner, sessionId, threadId, selection: [] }, live.signal);
    expect(ready.kind).toBe('ready');
    editor = post(base + '/tasks/reply', { sessionId, id: ready.id, result: { content: '' } }, live.signal);
    void editor.catch(() => undefined);

    const attachment = await upload('reference.png');
    attachmentId = attachment.assetId;
    const originalUrl = `data:image/png;base64,${screenshot.toString('base64')}`;
    const turn = await send(threadId, 'Design only the right half of the attached screenshots.', [attachment, {
      id: legacyId, source: 'inline', name: 'legacy.png', type: 'image/png', size: screenshot.byteLength, url: originalUrl,
    }]);
    const finished = await harness.waitForCompletedTurn(threadId, turn.turnId);
    await post(base + '/tasks/stop', { sessionId });
    await editor;

    const toolNames = observed[0]?.tools?.map((item) => item.function.name);
    expect(toolNames).toContain('design_crop_image');
    expect(toolNames).not.toContain('analyze_image');
    expect(JSON.stringify(observed[0]?.messages)).toContain(attachmentId);
    expect(JSON.stringify(observed[0]?.messages)).toContain(legacyId);
    const imageUrls = (request: ProviderRequest) => request.messages.flatMap(({ content }) => (
      Array.isArray(content) ? content.flatMap(({ image_url }) => image_url ? [image_url.url] : []) : []
    ));
    expect(imageUrls(observed[0]!)).toContain(originalUrl);
    const cropUrl = imageUrls(observed[1]!).find((url) => url !== originalUrl);
    expect(cropUrl).toMatch(/^data:image\/png;base64,/u);
    const cropped = await sharp(Buffer.from(cropUrl!.split(',')[1]!, 'base64')).raw().toBuffer({ resolveWithObject: true });
    expect(cropped.info).toMatchObject({ width: 2, height: 2 });
    expect([...cropped.data]).toEqual([0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255]);

    const runs = finished.messages.flatMap((message) => message.toolRuns ?? []);
    expect(runs).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'crop', status: 'success' }),
      expect.objectContaining({ id: 'outside', status: 'error' }),
      expect.objectContaining({ id: 'foreign', status: 'error' }),
      expect.objectContaining({ id: 'legacy', status: 'success' }),
    ]));
    const original = await fetch(`${harness.baseUrl}/v1/threads/${threadId}/attachments/${attachmentId}/image`, {
      headers: { Authorization: `Bearer ${harness.token}` },
    });
    expect(original.status).toBe(200);
    expect(Buffer.from(await original.arrayBuffer())).toEqual(screenshot);
  } finally {
    live.abort();
    await editor?.catch(() => undefined);
    await harness.close();
    if (provider.listening) await new Promise<void>((resolve, reject) => provider.close((error) => error ? reject(error) : resolve()));
  }
});
