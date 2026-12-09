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

it('restores independent text sizes without overwriting a legacy page scale', () => {
  window.localStorage.setItem('setusna-font-size', 'large');
  const appearance = renderHook(useAppearancePreferences);
  act(() => appearance.result.current.setInterfaceFontSize('16'));
  act(() => appearance.result.current.setMarkdownFontSize('18'));
  appearance.unmount();
  const reopened = renderHook(useAppearancePreferences);
  expect(reopened.result.current).toMatchObject({ interfaceFontSize: '16', markdownFontSize: '18', pageScale: '110' });
});
