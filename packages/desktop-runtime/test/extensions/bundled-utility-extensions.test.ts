import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

type BundledHandler = (
  payload: Record<string, unknown>,
  context: { cwd?: string },
) => Promise<Record<string, unknown>> | Record<string, unknown>;

describe('bundled Setsuna utility extensions', () => {
  it('discovers Claude rule paths at session start without embedding their contents', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'setsuna-claude-rules-'));
    const ruleDirectory = path.join(root, '.claude', 'rules', 'frontend');
    await mkdir(ruleDirectory, { recursive: true });
    await writeFile(path.join(ruleDirectory, 'react.md'), '# React rules\nNever inline secrets.\n');
    try {
      const entry = path.resolve('plugins', 'claude-rules', 'extension', 'entry.mjs');
      const extension = await import(pathToFileURL(entry).href);
      const handlers = new Map<string, BundledHandler>();
      await extension.default({ on: (name: string, handler: BundledHandler) => handlers.set(name, handler) });
      const sessionStart = handlers.get('session.start');
      expect(sessionStart).toBeDefined();
      await expect(sessionStart!({ source: 'startup' }, { cwd: root })).resolves.toMatchObject({
        context: [expect.stringContaining('.claude/rules/frontend/react.md')],
      });
      const outcome = await sessionStart!({ source: 'startup' }, { cwd: root });
      expect(JSON.stringify(outcome)).not.toContain('Never inline secrets');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
