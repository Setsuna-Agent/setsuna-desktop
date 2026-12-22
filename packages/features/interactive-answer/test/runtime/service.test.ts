import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { RuntimeThread } from '@setsuna-desktop/contracts';
import { saveState, type AnswerHost } from '../../src/contracts/index.js';
import { initial, reduce } from '../../src/runtime/projection.js';
import { AnswerService, projectAnswerSource } from '../../src/runtime/service.js';

const code = 'const [n,setN]=state("n",1);\nview("main", <NumberInput value={n} min={1} max={20} step={5} onChange={setN}/>);';
const block = { threadId: 'thread', turnId: 'turn', messageId: 'answer', blockId: 'list',
  digest: createHash('sha256').update(code).digest('hex') };
const source = { threadId: block.threadId, turnId: block.turnId, messageId: block.messageId, finished: true, images: false };
function fixture() {
  let projection = initial();
  const thread: RuntimeThread = {
    id: 'thread', title: 'Calculator', createdAt: '', updatedAt: '', archived: false, projectId: 'project',
    lastMessagePreview: '', messageCount: 2, lastSeq: 10, turns: [{ id: 'turn', status: 'completed', items: [] }],
    messages: [
      { id: 'tools', role: 'assistant', content: '', createdAt: '', turnId: 'turn', attachments: [
        { id: 'chart', source: 'generated', type: 'image/png', name: 'chart.png', size: 16, assetId: 'image' },
      ] },
      { id: 'answer', turnId: 'turn', role: 'assistant', phase: 'final_answer', status: 'complete',
        responseFormats: ['setsuna-ui@1'], createdAt: '', content: '```setsuna-ui v1 list\n' + code + '\n```' },
    ],
  };
  const host: AnswerHost = {
    async source(input) { return projectAnswerSource(thread, input); },
    async append(event, seq) {
      if (thread.lastSeq !== seq) return false;
      projection = reduce(projection, { ...event, seq: ++thread.lastSeq });
      return true;
    },
  };
  const restart = () => new AnswerService(host, {
    async read() { return { state: projection, throughSeq: thread.lastSeq }; },
  });
  return { restart, service: restart(), thread, host };
}

it('saves approved values once, rejects delayed writes after reset and invalidates rewritten source', async () => {
  const { restart, service, thread } = fixture();
  const save = { ...block, requestId: randomUUID(), expectedRevision: 0, values: { n: 9 } };
  await expect(service.update({ ...save, values: { secret: 123 } })).rejects.toThrow();
  await expect(service.update({ ...save, values: { n: 21 } })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await service.update(save);
  expect(await restart().update(save)).toEqual({ values: { n: 9 }, revision: 1 });
  expect((await restart().read(source)).blocks[0].values).toEqual({ n: 9 });
  expect(() => saveState.input.parse({ ...save, values: { token: 'sensitive' } })).toThrow();
  await service.update({ ...block, requestId: randomUUID(), expectedRevision: 1 });
  await expect(service.update(save)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect((await restart().read(source)).blocks[0].values).toEqual({});
  thread.messages[1].content = thread.messages[1].content.replace('state("n",1)', 'state("n",2)');
  expect((await service.read(source)).blocks[0]).toMatchObject({ revision: 0, values: {}, digest: expect.not.stringMatching(block.digest) });
  await expect(service.update({ ...save, expectedRevision: 2 })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
});

it('rechecks an intervening thread event without overwriting a competing edit of the same block', async () => {
  const { service, restart, thread, host } = fixture();
  const append = host.append;
  const write = (n: number, expectedRevision: number) =>
    ({ ...block, requestId: randomUUID(), expectedRevision, values: { n } });
  host.append = async (event, seq) => {
    host.append = append;
    thread.lastSeq++;
    return append(event, seq);
  };
  expect(await service.update(write(5, 0))).toEqual({ revision: 1, values: { n: 5 } });

  host.append = async (event, seq) => {
    host.append = append;
    await restart().update(write(8, 1));
    return append(event, seq);
  };
  await expect(service.update(write(6, 1))).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect((await restart().read(source)).blocks[0]).toMatchObject({ revision: 2, values: { n: 8 } });
});

it('only exposes generated images from the authorized turn to a visible assistant reply', async () => {
  const { service, thread } = fixture();
  const request = { ...source, finished: false, images: true };
  expect(await service.read(request)).toEqual({ images: ['chart'], blocks: [] });
  thread.messages[0].turnId = 'earlier';
  expect(await service.read(request)).toEqual({ images: [], blocks: [] });
  thread.messages[0].turnId = 'turn';
  thread.messages[1].role = 'user';
  await expect(service.read(request)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  thread.messages[1].role = 'assistant';
  thread.messages[1].responseFormats = undefined;
  expect(await service.read(request)).toEqual({ images: [], blocks: [] });
  await expect(service.read(source)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
});

it('restores only approved checkbox, rating and option values from a mixed form', async () => {
  const { service, thread, restart } = fixture();
  const form = `const [ok,check]=state("ok",false);
    const [stars,rate]=state("stars",1);
    const [plan,pick]=state("plan",0);
    const [page,turn]=state("page",1);
    const tiers=["A","B"];
    const [tags,choose]=state("tags",[]);
    view("main", <Stack>
      <Checkbox label="Enabled" checked={ok} onChange={check}/>
      <StarRating label="Score" max={3} value={stars} onChange={rate}/>
      <OptionCards label="Tier" options={tiers} value={plan} onChange={pick}/>
      <Pagination value={page} totalPages={tiers.length} onChange={turn}/>
      <Chips label="Tags" options={["A","B"]} value={tags} onChange={choose}/>
    </Stack>);`;
  thread.messages[1].content = thread.messages[1].content.replace(code, form);
  const save = { ...block, requestId: randomUUID(), expectedRevision: 0,
    digest: createHash('sha256').update(form).digest('hex') };
  const values = { ok: true, stars: 3, plan: 1, page: 2 };
  for (const invalid of [{ stars: 4 }, { plan: 2 }, { page: 3 }, { ok: 1 }, { tags: 0 }]) {
    await expect(service.update({ ...save, values: { ...values, ...invalid } })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  }
  await service.update({ ...save, values });
  expect((await restart().read(source)).blocks[0].values).toEqual(values);
});

it('validates dependent bounds against the values a future session would restore', async () => {
  const { service, thread } = fixture();
  const dynamic = `const [limit,setLimit]=state("limit",10);
    const [n,setN]=state("n",8);
    view("main", <Stack>
      <NumberInput value={limit} min={1} max={30} onChange={setLimit}/>
      <NumberInput value={n} min={1} max={limit} onChange={setN}/>
    </Stack>);`;
  thread.messages[1].content = thread.messages[1].content.replace(code, dynamic);
  const save = { ...block, requestId: randomUUID(), expectedRevision: 0,
    digest: createHash('sha256').update(dynamic).digest('hex') };
  await expect(service.update({ ...save, values: { n: 15 } })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  await expect(service.update({ ...save, values: { limit: 5 } })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });
  expect((await service.read(source)).blocks[0].revision).toBe(0);
  await service.update({ ...save, values: { n: 15, limit: 20 } });
  expect((await service.read(source)).blocks[0].values).toEqual({ n: 15, limit: 20 });
});
