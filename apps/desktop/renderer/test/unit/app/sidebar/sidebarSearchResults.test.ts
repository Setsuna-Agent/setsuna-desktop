import type { RuntimeThreadSummary } from '@setsuna-desktop/contracts';
import { describe, expect, it } from 'vitest';
import { buildSidebarSearchResults } from '../../../../src/app/sidebar/sidebarSearchResults.js';

describe('buildSidebarSearchResults', () => {
  it('ranks title matches before message matches returned by runtime search', () => {
    const results = buildSidebarSearchResults({
      projectFallback: 'Project',
      projectNameById: new Map([['project_1', 'Setsuna']]),
      query: 'needle',
      threads: [
        summary({
          id: 'message-match',
          projectId: 'project_1',
          searchMatchMessageId: 'message-1',
          searchMatchPreview: 'Older content with a needle inside it.',
          title: 'General discussion',
        }),
        summary({ id: 'title-match', title: 'Needle planning', lastMessagePreview: 'needle' }),
      ],
    });

    expect(results.map((result) => result.thread.id)).toEqual(['title-match', 'message-match']);
    expect(results[0].match).toBeUndefined();
    expect(results[1]).toMatchObject({
      match: { messageId: 'message-1', query: 'needle' },
      matchText: expect.stringContaining('needle'),
      sourceLabel: 'Setsuna',
    });
  });

  it('excludes side conversations and collaboration child threads from search results', () => {
    const results = buildSidebarSearchResults({
      projectFallback: 'Project',
      projectNameById: new Map(),
      query: 'needle',
      threads: [
        summary({ id: 'primary', title: 'Needle planning' }),
        summary({ id: 'assistant', featureId: 'assistants', title: 'Needle assistant' }),
        summary({ id: 'child', parentThreadId: 'primary', title: 'Needle scout' }),
        summary({ id: 'side', kind: 'side', parentThreadId: 'primary', title: 'Needle side chat' }),
      ],
    });

    expect(results.map((result) => result.thread.id)).toEqual(['primary', 'assistant']);
  });
});

function summary(overrides: Partial<RuntimeThreadSummary>): RuntimeThreadSummary {
  return {
    id: 'thread',
    title: 'Thread',
    createdAt: '2026-08-04T00:00:00.000Z',
    updatedAt: '2026-08-04T00:00:00.000Z',
    archived: false,
    messageCount: 1,
    lastMessagePreview: 'Latest preview',
    ...overrides,
  };
}
