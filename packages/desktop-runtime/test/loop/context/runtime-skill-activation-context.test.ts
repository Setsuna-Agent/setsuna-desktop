import type { RuntimeMessage } from '@setsuna-desktop/contracts';
import { describe, expect, it } from 'vitest';
import { currentTurnCapabilityInputs } from '../../../src/loop/context/runtime-skill-activation-context.js';

describe('current turn capability activation', () => {
  it('ignores runtime and agent context even when it uses the user role', () => {
    const contexts: Partial<RuntimeMessage>[] = [
      { promptSource: 'collaboration', visibility: 'model' },
      { promptSource: 'collaboration' },
      { visibility: 'model' },
      { promptSource: 'hook' },
      { promptSource: 'runtime_context' },
      { contextCompaction: {} as RuntimeMessage['contextCompaction'] },
      { role: 'assistant' },
      { role: 'tool' },
    ];
    const input = message('Check git status.');
    expect(currentTurnCapabilityInputs([
      input,
      ...contexts.map((context) => message('Found report.docx and [$Vercel](plugin://vercel)', context)),
    ], 'turn_current').taskText).toBe(input.content);
  });

  it('keeps assigned tasks and user steering but excludes attachment metadata from Plugin selection', () => {
    const task = message('Create a docx report.', { inputKind: 'subagent_task', promptSource: 'collaboration', visibility: 'transcript' });
    const correction = message('Also inspect the attachment.', {
      attachments: [
        { id: 'input', name: '[$PDF](plugin://pdf)', type: 'application/pdf', size: 10, url: 'data:application/pdf;base64,' },
        { id: 'hidden', name: 'hidden.svg', type: 'image/svg+xml', size: 10, url: 'data:,', modelVisible: false },
        { id: 'output', name: 'generated.png', type: 'image/png', size: 10, source: 'generated', assetId: 'asset' },
      ],
    });
    expect(currentTurnCapabilityInputs([task, correction], 'turn_current').taskText)
      .toBe('Create a docx report.\nAlso inspect the attachment.');
  });

  it('supports unscoped legacy input without falling back to another turn or a context message', () => {
    const legacy = message('Inspect code.', { turnId: undefined });
    const hidden = message('Use PDF.', { turnId: undefined, visibility: 'model' });
    const previous = message('Create a docx report.', { turnId: 'turn_previous' });
    expect(currentTurnCapabilityInputs([legacy, hidden], 'turn_current').taskText).toBe('Inspect code.');
    expect(currentTurnCapabilityInputs([previous, hidden], 'turn_current').taskText).toBe('');
    expect(currentTurnCapabilityInputs([legacy, message('Check git status.')], 'turn_current').taskText).toBe('Check git status.');
  });

  it('preserves the original user choices on regeneration and adds only the user’s own steering', () => {
    const original = message('[$Camera](plugin://camera) [@Reviewer](agent://reviewer)', { turnId: 'old', skillIds: ['capture'] });
    const other = '[$Other](plugin://other) [@Other](agent://other)';
    const steered = currentTurnCapabilityInputs([
      message(other, { turnId: 'old', skillIds: ['earlier'] }),
      original,
      message(other, { turnId: 'regenerated', promptSource: 'collaboration', inputKind: 'subagent_task', skillIds: ['inherited'] }),
      message(other, { turnId: 'regenerated', visibility: 'model', skillIds: ['from-context'] }),
      message('[@Detail](agent://detail)', { turnId: 'regenerated', skillIds: ['inspect'] }),
    ], 'regenerated', original.id);
    expect(steered.taskText).toContain(other);
    expect(steered.userSelections).toEqual({ pluginIds: ['camera'], skillIds: ['capture', 'inspect'] });
    expect(steered.collaborationRoles).toEqual(['reviewer', 'detail']);
  });
});

function message(content: string, fields: Partial<RuntimeMessage> = {}): RuntimeMessage {
  return { id: content, turnId: 'turn_current', role: 'user', content, createdAt: '', ...fields };
}
