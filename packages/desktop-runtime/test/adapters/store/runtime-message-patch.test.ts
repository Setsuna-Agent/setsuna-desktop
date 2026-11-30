import { describe, expect, it } from 'vitest';
import { normalizeRuntimeMessagePatch } from '../../../src/adapters/store/runtime-message-patch.js';

describe('normalizeRuntimeMessagePatch', () => {
  it('preserves selected Skill IDs but clears stale ranges when content changes', () => {
    const message = {
      content: 'Review original',
      skillIds: ['skill_review'],
      skillReferences: [{ skillId: 'skill_review', start: 0, end: 6 }],
    };
    const patch = normalizeRuntimeMessagePatch(message, { content: 'prefix Review original' });
    expect(patch).not.toHaveProperty('skillIds');
    expect({ ...message, ...patch }).toEqual({
      content: 'prefix Review original',
      skillIds: ['skill_review'],
      skillReferences: [],
    });
  });

  it('persists valid explicit replacement metadata', () => {
    expect(normalizeRuntimeMessagePatch({
      content: 'Old Skill prompt',
      skillIds: ['skill_old'],
      skillReferences: [{ skillId: 'skill_old', start: 0, end: 9 }],
    }, {
      content: 'New Skill prompt',
      skillIds: ['skill_new'],
      skillReferences: [{ skillId: 'skill_new', start: 0, end: 9 }],
    })).toEqual({
      content: 'New Skill prompt',
      skillIds: ['skill_new'],
      skillReferences: [{ skillId: 'skill_new', start: 0, end: 9 }],
    });
  });
});
