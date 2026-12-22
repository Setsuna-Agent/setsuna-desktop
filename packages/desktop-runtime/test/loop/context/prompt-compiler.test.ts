import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { describe, expect, it } from 'vitest';
import { compileRuntimePrompt, PromptPlacements, type RuntimePromptFragment } from '../../../src/loop/context/prompt-compiler.js';

describe('compileRuntimePrompt', () => {
  it('orders fragments by authority and keeps conversation history last', () => {
    const conversation: RuntimeMessage[] = [{
      id: 'current_user',
      role: 'user',
      content: 'Current request',
      createdAt: '2026-07-14T00:00:00.000Z',
    }];
    const result = compileRuntimePrompt({
      createdAt: '2026-07-14T00:00:01.000Z',
      conversationMessages: conversation,
      fragments: [
        { id: 'memory', role: 'user', source: 'memory', trust: 'external', lifecycle: 'turn', content: 'Old memory' },
        { id: 'policy', role: 'developer', source: 'tool_policy', trust: 'runtime', lifecycle: 'runtime', content: 'Tool policy' },
        { id: 'base', role: 'system', source: 'product', trust: 'runtime', lifecycle: 'runtime', content: 'Base policy' },
      ],
    });

    expect(result.messages.map((message) => [message.id, message.role])).toEqual([
      ['base', 'system'],
      ['policy', 'developer'],
      ['memory', 'user'],
      ['current_user', 'user'],
    ]);
    expect(result.manifest).toEqual([
      expect.objectContaining({ id: 'base', role: 'system', source: 'product', trust: 'runtime' }),
      expect.objectContaining({ id: 'policy', role: 'developer', source: 'tool_policy', trust: 'runtime' }),
      expect.objectContaining({ id: 'memory', role: 'user', source: 'memory', trust: 'external' }),
    ]);
    expect(result.manifest[0].contentHash).toMatch(/^sha256:/);
  });

  it('appends new context at the requesting user turn, keeps earlier anchors and drops revoked context', () => {
    const placements = new PromptPlacements();
    const history: RuntimeMessage[] = [];
    const compile = (fragments: RuntimePromptFragment[]) => compileRuntimePrompt({
      createdAt: 'now', fragments, conversationMessages: history,
      placements: placements.resolve('thread', fragments, history),
    }).messages.map(message => message.id);
    const memory: RuntimePromptFragment = {
      id: 'memory', role: 'user', source: 'memory', trust: 'external', lifecycle: 'turn', content: 'Use metric units.',
    };
    history.push({ role: 'user', id: 'one', content: 'Find the measurements', createdAt: 'now' });
    const first = compile([memory]);
    history.push(
      { role: 'assistant', id: 'answer', content: 'Found them', createdAt: 'now' },
      { role: 'user', id: 'two', content: 'Include the reference', createdAt: 'now' },
    );
    const reference = { ...memory, id: 'ref', content: 'Reference measurements' };
    const second = compile([memory, reference]);
    expect(second).toEqual([...first, 'answer', 'ref', 'two']);
    history.push(
      { role: 'assistant', id: 'lookup', content: '', createdAt: 'now' },
      { role: 'tool', id: 'result-1', content: 'first', createdAt: 'now' },
      { role: 'tool', id: 'result-2', content: 'second', createdAt: 'now' },
    );
    const external: RuntimePromptFragment = { ...memory, id: 'mcp', source: 'tool_external_context', content: 'New provider' };
    const activated = compile([memory, external, reference]);
    expect(activated).toEqual([...second, 'lookup', 'result-1', 'result-2', 'mcp']);
    history.push({ role: 'user', id: 'three', content: 'Compare them', createdAt: 'now' });
    expect(compile([memory, external, reference])).toEqual([...activated, 'three']);
    expect(compile([reference])).toEqual(['one', 'answer', 'ref', 'two', 'lookup', 'result-1', 'result-2', 'three']);
  });

  it('drops empty transient fragments without changing conversation messages', () => {
    const conversation: RuntimeMessage[] = [{ id: 'user', role: 'user', content: 'Hello', createdAt: 'now' }];
    const result = compileRuntimePrompt({
      createdAt: 'now',
      conversationMessages: conversation,
      fragments: [{ id: 'empty', role: 'developer', source: 'hook', trust: 'trusted_local', lifecycle: 'turn', content: '  ' }],
    });

    expect(result.messages).toEqual(conversation);
    expect(result.manifest).toEqual([]);
  });
});
