// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { useAppearancePreferences } from '../../../../src/shared/preferences/useAppearancePreferences.js';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('style');
  delete document.documentElement.dataset.fontSize;
  delete document.documentElement.dataset.fontFamily;
  delete document.documentElement.dataset.fontWeight;
});

it('saves interface and Markdown sizes separately from each other and from page scale', () => {
  window.localStorage.setItem('setusna-font-size', 'large');
  const appearance = renderHook(useAppearancePreferences);
  expect(appearance.result.current).toMatchObject({ interfaceFontSize: '14', markdownFontSize: '14', pageScale: '110' });

  act(() => appearance.result.current.setInterfaceFontSize('16'));
  expect(appearance.result.current).toMatchObject({ interfaceFontSize: '16', markdownFontSize: '14', pageScale: '110' });

  act(() => appearance.result.current.setMarkdownFontSize('18'));
  expect(appearance.result.current).toMatchObject({ interfaceFontSize: '16', markdownFontSize: '18', pageScale: '110' });

  act(() => appearance.result.current.setPageScale('95'));
  appearance.unmount();
  const reopened = renderHook(useAppearancePreferences);
  expect(reopened.result.current).toMatchObject({ interfaceFontSize: '16', markdownFontSize: '18', pageScale: '95' });
});
