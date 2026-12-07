// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodePatchView } from '../../../../src/shared/code/PierreCode.js';
import { codeDiffLinesToPatch, type CodeDiffLine } from '../../../../src/shared/code/diffPatch.js';
import { WorkspaceContentFind } from '../../../../src/features/workspace/WorkspaceContentFind.js';
import { CONTENT_FIND_REQUEST } from '../../../../src/shared/find/useContentFindTarget.js';
import { APP_LOCALE_STORAGE_KEY, I18nProvider, useI18n } from '../../../../src/shared/i18n/I18nProvider.js';

const highlights = new Map<string, Set<Range>>();
beforeEach(() => {
  vi.stubGlobal('Highlight', class extends Set<Range> {
    priority = 0;
    constructor(...ranges: Range[]) { super(ranges); }
  });
  vi.stubGlobal('CSS', { highlights });
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 10, 50, 20));
});
afterEach(() => {
  cleanup();
  highlights.clear();
  localStorage.removeItem(APP_LOCALE_STORAGE_KEY);
  document.documentElement.removeAttribute('lang');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CodePatchView patch updates', () => {
  it.each(['unified', 'split'] as const)('expands 50 lines per successful click and preserves the gap when switching languages (%s)', async (layout) => {
    const contents = Array.from({ length: 144 }, (_, index) => `line ${index + 1}\n`).join('');
    const readError = new Error('Version unavailable');
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    const loadDiffFiles = vi.fn(async () => ({
      oldFile: { name: 'notes.txt', contents },
      newFile: { name: 'notes.txt', contents: contents.replace('line 121', 'edited') },
    })).mockRejectedValueOnce(readError);
    const patchText = 'diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -121 +121 @@\n-line 121\n+edited\n';
    const view = render(<I18nProvider initialLocale="zh-CN">
      <SwitchLanguage />
      <CodePatchView layout={layout} loadDiffFiles={loadDiffFiles} patch={patchText} virtualized={layout === 'split'} />
    </I18nProvider>);
    const root = view.container.querySelector('diffs-container')!.shadowRoot!;
    const gap = () => root.querySelector('[data-expand-index="0"]');
    const hasLine = (number: number) => root.querySelector(`[data-line="${number}"]`)?.textContent === `line ${number}`;
    const hiddenLines = () => gap()?.querySelector('[data-unmodified-lines]')?.textContent;
    const trailingLines = () => root.querySelector('[data-separator-last] [data-unmodified-lines]')?.textContent;
    await waitFor(() => expect(trailingLines()).toBe('可能还有未修改的行'));
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    await waitFor(() => expect(hiddenLines()).toBe('120 unmodified lines'));
    expect(trailingLines()).toBe('More unchanged context may be available');
    expect(loadDiffFiles).not.toHaveBeenCalled();

    fireEvent.click(gap()!.querySelector('[aria-label="Expand unchanged lines above"]')!);
    await waitFor(() => expect(report).toHaveBeenCalledWith(readError));
    expect(hiddenLines()).toBe('120 unmodified lines');
    fireEvent.click(gap()!.querySelector('[aria-label="Expand unchanged lines above"]')!);
    await waitFor(() => expect(hasLine(71)).toBe(true));
    expect(hasLine(70)).toBe(false);
    expect(hasLine(1)).toBe(false);

    fireEvent.click(gap()!.querySelector('[aria-label="Expand unchanged lines below"]')!);
    await waitFor(() => expect(hasLine(50)).toBe(true));
    expect(hasLine(51)).toBe(false);
    expect(hasLine(71)).toBe(true);
    expect(hiddenLines()).toBe('20 unmodified lines');

    fireEvent.click(screen.getByRole('button', { name: '中文' }));
    await waitFor(() => expect(hiddenLines()).toBe('20 行未修改'));
    expect(trailingLines()).toBe('23 行未修改');
    fireEvent.click(gap()!.querySelector('[aria-label="向上展开未修改行"]')!);
    await waitFor(() => expect(gap()).toBeNull());
    expect(hasLine(51)).toBe(true);
    expect(hasLine(70)).toBe(true);
    expect(loadDiffFiles).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('replaces same-path diff contents without reopening (virtualized=%s)', async (virtualized) => {
    const contents = ['id,value', '1,old', '2,keep', '3,new'];
    const unstagedPatch = patch('Created', contents.map((content, index) => ({
      type: 'added', newLine: index + 1, content,
    })));
    const latestPatch = patch('Modified', [
      { type: 'context', oldLine: 3, newLine: 3, content: '2,keep' },
      { type: 'added', newLine: 4, content: '3,new' },
    ]);
    const refreshedPatch = patch('Modified', [
      { type: 'context', oldLine: 3, newLine: 3, content: '2,keep' },
      { type: 'removed', oldLine: 4, content: '3,new' },
      { type: 'added', newLine: 4, content: '3,updated' },
    ]);
    const surface = (value: string) => <WorkspaceContentFind placement="side"><CodePatchView patch={value} layout="split" virtualized={virtualized} /></WorkspaceContentFind>;
    const view = render(surface(unstagedPatch));
    const container = view.container.querySelector('diffs-container');
    const lines = (type: 'change-addition' | 'change-deletion') => Array.from(
      container?.shadowRoot?.querySelectorAll(`[data-line][data-line-type="${type}"]`) ?? [],
      (line) => line.textContent?.trim(),
    );

    await waitFor(() => expect(lines('change-addition')).toEqual(contents));
    act(() => view.container.querySelector('[data-content-find-scope]')!.dispatchEvent(new Event(CONTENT_FIND_REQUEST)));
    fireEvent.change(screen.getByRole('textbox', { name: '搜索当前面板内容' }), { target: { value: 'new' } });
    const activeType = () => [...(highlights.get('content-find-active') ?? [])][0]
      ?.startContainer.parentElement?.closest<HTMLElement>('[data-line-type]')?.dataset.lineType;
    await waitFor(() => expect(activeType()).toBe('change-addition'));

    // Switching review sources keeps the same file open but changes its baseline.
    view.rerender(surface(latestPatch));
    await waitFor(() => expect(lines('change-addition')).toEqual(['3,new']));
    expect(lines('change-deletion')).toEqual([]);

    // A refresh can change the content again without changing the path or source.
    view.rerender(surface(refreshedPatch));
    await waitFor(() => {
      expect(lines('change-addition')).toEqual(['3,updated']);
      expect(lines('change-deletion')).toEqual(['3,new']);
    });
    await waitFor(() => expect(activeType()).toBe('change-deletion'));

    view.rerender(surface(unstagedPatch));
    await waitFor(() => expect(lines('change-addition')).toEqual(contents));
    expect(lines('change-deletion')).toEqual([]);
    expect(view.container.querySelector('diffs-container')).toBe(container);
  });
});

function SwitchLanguage() {
  const { locale, setLocale } = useI18n();
  const next = locale === 'zh-CN' ? 'en-US' : 'zh-CN';
  return <button type="button" onClick={() => setLocale(next)}>{next === 'en-US' ? 'English' : '中文'}</button>;
}

function patch(action: 'Created' | 'Modified', lines: CodeDiffLine[]): string {
  return codeDiffLinesToPatch({ action, lines, path: 'sample-data.csv' });
}
