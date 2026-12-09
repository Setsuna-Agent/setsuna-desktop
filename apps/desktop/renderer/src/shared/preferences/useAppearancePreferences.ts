import { useCallback, useEffect, useState } from 'react';
import { readBrowserStorageValue, writeBrowserStorageValue } from './browserStorage.js';

export const pageScaleOptions = ['80', '85', '90', '95', '100', '105', '110', '115', '120'] as const;
export type PageScaleMode = typeof pageScaleOptions[number];

export const textFontSizeOptions = ['12', '13', '14', '15', '16', '17', '18'] as const;
export type TextFontSize = typeof textFontSizeOptions[number];

export const fontWeightOptions = [
  { label: '较细', value: '400' },
  { label: '标准（默认）', value: '500' },
  { label: '较粗', value: '600' },
] as const;
export type FontWeightMode = typeof fontWeightOptions[number]['value'];

export type FontPlatform = 'mac' | 'windows';
type FontPlatformScope = FontPlatform | 'all';
type FontFamilyOptionConfig = {
  label: string;
  value: string;
  css: string;
  platforms: readonly FontPlatformScope[];
};

export const fontFamilyOptions = [
  {
    label: 'System Default',
    value: 'system',
    css: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Figtree',
    value: 'figtree',
    css: '"Figtree", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", ui-sans-serif, system-ui, sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Geist Sans',
    value: 'geist',
    css: 'Geist, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Inter',
    value: 'inter',
    css: 'Inter, "PingFang SC", "Hiragino Sans GB", "Segoe UI", "Microsoft YaHei UI", ui-sans-serif, system-ui, sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Helvetica Neue',
    value: 'helveticaNeue',
    css: '"Helvetica Neue", Helvetica, Arial, "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['mac'],
  },
  {
    label: 'Helvetica',
    value: 'helvetica',
    css: 'Helvetica, "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['mac'],
  },
  {
    label: 'Arial',
    value: 'arial',
    css: 'Arial, "Helvetica Neue", Helvetica, "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Arial Narrow',
    value: 'arialNarrow',
    css: '"Arial Narrow", Arial, "Helvetica Neue", "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Arial Black',
    value: 'arialBlack',
    css: '"Arial Black", Arial, "Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Arial Rounded MT Bold',
    value: 'arialRounded',
    css: '"Arial Rounded MT Bold", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['mac'],
  },
  {
    label: 'Arial Unicode MS',
    value: 'arialUnicode',
    css: '"Arial Unicode MS", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif',
    platforms: ['mac'],
  },
  {
    label: 'Segoe UI Variable',
    value: 'segoeUiVariable',
    css: '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Segoe UI',
    value: 'segoeUi',
    css: '"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Microsoft YaHei UI',
    value: 'microsoftYaheiUi',
    css: '"Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Microsoft YaHei',
    value: 'microsoftYahei',
    css: '"Microsoft YaHei", "Microsoft YaHei UI", "Segoe UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Microsoft JhengHei UI',
    value: 'microsoftJhengheiUi',
    css: '"Microsoft JhengHei UI", "Microsoft JhengHei", "Segoe UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Microsoft JhengHei',
    value: 'microsoftJhenghei',
    css: '"Microsoft JhengHei", "Microsoft JhengHei UI", "Segoe UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'SimSun',
    value: 'simSun',
    css: 'SimSun, NSimSun, "Microsoft YaHei UI", "Microsoft YaHei", serif',
    platforms: ['windows'],
  },
  {
    label: 'SimHei',
    value: 'simHei',
    css: 'SimHei, "Microsoft YaHei UI", "Microsoft YaHei", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Consolas',
    value: 'consolas',
    css: 'Consolas, "Courier New", "Microsoft YaHei UI", monospace',
    platforms: ['windows'],
  },
  {
    label: 'Courier New',
    value: 'courierNew',
    css: '"Courier New", Consolas, Menlo, Monaco, monospace',
    platforms: ['all'],
  },
  {
    label: 'Calibri',
    value: 'calibri',
    css: 'Calibri, "Segoe UI", "Microsoft YaHei UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Cambria',
    value: 'cambria',
    css: 'Cambria, Georgia, "Times New Roman", serif',
    platforms: ['windows'],
  },
  {
    label: 'Candara',
    value: 'candara',
    css: 'Candara, Calibri, "Segoe UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Trebuchet MS',
    value: 'trebuchetMs',
    css: '"Trebuchet MS", "Segoe UI", Arial, sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Georgia',
    value: 'georgia',
    css: 'Georgia, "Times New Roman", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", serif',
    platforms: ['all'],
  },
  {
    label: 'Times New Roman',
    value: 'timesNewRoman',
    css: '"Times New Roman", Times, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", serif',
    platforms: ['all'],
  },
  {
    label: 'Menlo',
    value: 'menlo',
    css: 'Menlo, Monaco, "SF Mono", "PingFang SC", "Hiragino Sans GB", monospace',
    platforms: ['mac'],
  },
  {
    label: 'Monaco',
    value: 'monaco',
    css: 'Monaco, Menlo, "SF Mono", "PingFang SC", "Hiragino Sans GB", monospace',
    platforms: ['mac'],
  },
  {
    label: 'Microsoft Sans Serif',
    value: 'microsoftSansSerif',
    css: '"Microsoft Sans Serif", "Segoe UI", Arial, sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Verdana',
    value: 'verdana',
    css: 'Verdana, Geneva, "Segoe UI", "Microsoft YaHei UI", sans-serif',
    platforms: ['all'],
  },
  {
    label: 'Tahoma',
    value: 'tahoma',
    css: 'Tahoma, Geneva, "Segoe UI", "Microsoft YaHei UI", sans-serif',
    platforms: ['windows'],
  },
  {
    label: 'Serif',
    value: 'serif',
    css: 'serif',
    platforms: ['all'],
  },
] as const satisfies readonly FontFamilyOptionConfig[];

export type FontFamilyMode = typeof fontFamilyOptions[number]['value'];
export type FontFamilyOption = typeof fontFamilyOptions[number];

// Keep the persisted key used before the page-scale preference was renamed.
const pageScaleStorageKey = 'setusna-font-size';
const interfaceFontSizeStorageKey = 'setsuna-interface-font-size';
const markdownFontSizeStorageKey = 'setsuna-markdown-font-size';
const fontFamilyStorageKey = 'setusna-font-family';
const fontWeightStorageKey = 'setusna-font-weight';
const defaultFontFamily: FontFamilyMode = 'system';
const defaultFontWeight: FontWeightMode = '500';
const defaultTextFontSize: TextFontSize = '14';
const appearanceChangeEventName = 'setsuna-appearance-change';

const legacyPageScaleMap: Record<string, PageScaleMode> = {
  small: '90',
  medium: '100',
  large: '110',
  xlarge: '115',
};

const legacyFontFamilyMap: Partial<Record<string, FontFamilyMode>> = {
  apple: 'system',
  arialRoundedMtBold: 'arialRounded',
  hiraginoSansGb: 'system',
  mono: 'courierNew',
  pingFangSc: 'system',
  roboto: 'helveticaNeue',
  sfProDisplay: 'system',
  sfProText: 'system',
};

export function useAppearancePreferences() {
  const [pageScale, setPageScaleState] = useState(getInitialPageScale);
  const [fontFamily, setFontFamilyState] = useState<FontFamilyMode>(() => getInitialFontFamily());
  const [fontWeight, setFontWeightState] = useState<FontWeightMode>(() => getInitialFontWeight());
  const [interfaceFontSize, setInterfaceFontSizeState] = useState(getInitialInterfaceFontSize);
  const [markdownFontSize, setMarkdownFontSizeState] = useState(getInitialMarkdownFontSize);

  useEffect(() => {
    applyAppearance(pageScale, fontFamily, fontWeight);
  }, [fontFamily, pageScale, fontWeight]);

  useEffect(() => {
    applyTextFontSizes(interfaceFontSize, markdownFontSize);
  }, [interfaceFontSize, markdownFontSize]);

  useEffect(() => {
    const handleAppearanceChange = () => {
      setPageScaleState(getInitialPageScale());
      setFontFamilyState(getInitialFontFamily());
      setFontWeightState(getInitialFontWeight());
      setInterfaceFontSizeState(getInitialInterfaceFontSize());
      setMarkdownFontSizeState(getInitialMarkdownFontSize());
    };
    window.addEventListener(appearanceChangeEventName, handleAppearanceChange);
    window.addEventListener('storage', handleAppearanceChange);
    return () => {
      window.removeEventListener(appearanceChangeEventName, handleAppearanceChange);
      window.removeEventListener('storage', handleAppearanceChange);
    };
  }, []);

  const setPageScale = useCallback((nextPageScale: PageScaleMode) => {
    writeBrowserStorageValue(pageScaleStorageKey, nextPageScale);
    setPageScaleState(nextPageScale);
    applyAppearance(nextPageScale, getInitialFontFamily(), getInitialFontWeight());
    window.dispatchEvent(new CustomEvent(appearanceChangeEventName));
  }, []);

  const setFontFamily = useCallback((nextFontFamily: FontFamilyMode) => {
    writeBrowserStorageValue(fontFamilyStorageKey, nextFontFamily);
    setFontFamilyState(nextFontFamily);
    applyAppearance(getInitialPageScale(), nextFontFamily, getInitialFontWeight());
    window.dispatchEvent(new CustomEvent(appearanceChangeEventName));
  }, []);

  const setFontWeight = useCallback((nextFontWeight: FontWeightMode) => {
    writeBrowserStorageValue(fontWeightStorageKey, nextFontWeight);
    setFontWeightState(nextFontWeight);
    applyAppearance(getInitialPageScale(), getInitialFontFamily(), nextFontWeight);
    window.dispatchEvent(new CustomEvent(appearanceChangeEventName));
  }, []);

  const setInterfaceFontSize = useCallback((size: TextFontSize) => {
    if (!writeBrowserStorageValue(interfaceFontSizeStorageKey, size)) {
      setInterfaceFontSizeState(size);
      return;
    }
    window.dispatchEvent(new CustomEvent(appearanceChangeEventName));
  }, []);

  const setMarkdownFontSize = useCallback((size: TextFontSize) => {
    if (!writeBrowserStorageValue(markdownFontSizeStorageKey, size)) {
      setMarkdownFontSizeState(size);
      return;
    }
    window.dispatchEvent(new CustomEvent(appearanceChangeEventName));
  }, []);

  return {
    fontFamily, fontWeight, interfaceFontSize, markdownFontSize, pageScale,
    setFontFamily, setFontWeight, setInterfaceFontSize, setMarkdownFontSize, setPageScale,
  };
}

export function initializeAppearancePreference(): void {
  applyAppearance(getInitialPageScale(), getInitialFontFamily(), getInitialFontWeight());
  applyTextFontSizes(getInitialInterfaceFontSize(), getInitialMarkdownFontSize());
}

function getInitialPageScale(): PageScaleMode {
  const saved = readBrowserStorageValue(pageScaleStorageKey);
  if (pageScaleOptions.includes(saved as PageScaleMode)) return saved as PageScaleMode;
  return saved ? legacyPageScaleMap[saved] ?? '100' : '100';
}

function readTextFontSize(key: string): TextFontSize {
  const saved = readBrowserStorageValue(key);
  return textFontSizeOptions.find((size) => size === saved) ?? defaultTextFontSize;
}

function getInitialInterfaceFontSize(): TextFontSize {
  return readTextFontSize(interfaceFontSizeStorageKey);
}

function getInitialMarkdownFontSize(): TextFontSize {
  return readTextFontSize(markdownFontSizeStorageKey);
}

function getInitialFontFamily(): FontFamilyMode {
  const saved = readBrowserStorageValue(fontFamilyStorageKey);
  if (fontFamilyOptions.some((item) => item.value === saved)) return saved as FontFamilyMode;
  return saved ? legacyFontFamilyMap[saved] ?? defaultFontFamily : defaultFontFamily;
}

function getInitialFontWeight(): FontWeightMode {
  const saved = readBrowserStorageValue(fontWeightStorageKey);
  if (fontWeightOptions.some((item) => item.value === saved)) return saved as FontWeightMode;
  return defaultFontWeight;
}

function applyAppearance(pageScale: PageScaleMode, fontFamily: FontFamilyMode, fontWeight: FontWeightMode): void {
  const font = fontFamilyOptions.find((item) => item.value === fontFamily) ?? fontFamilyOptions[0];
  document.documentElement.dataset.fontSize = pageScale;
  document.documentElement.dataset.fontFamily = fontFamily;
  document.documentElement.dataset.fontWeight = fontWeight;
  document.documentElement.style.setProperty('--app-font-family', font.css);
  document.documentElement.style.setProperty('--app-font-weight', fontWeight);
  syncNativeTitlebarScale(Number(pageScale) / 100);
}

function applyTextFontSizes(interfaceFontSize: TextFontSize, markdownFontSize: TextFontSize): void {
  document.documentElement.style.setProperty('--app-ui-font-size', `${interfaceFontSize}px`);
  document.documentElement.style.setProperty('--app-markdown-font-size', `${markdownFontSize}px`);
}

function syncNativeTitlebarScale(pageScale: number): void {
  if (typeof window === 'undefined') return;
  const bridge = window.setsunaDesktop;
  if (!bridge || bridge.desktop.platform !== 'darwin') return;
  // macOS 原生红绿灯按钮不参与 CSS 缩放，因此由主进程保持其与缩放后标题栏对齐。
  void bridge.windowControls.setTitlebarScale(pageScale).catch(() => undefined);
}

export function getFontPlatform(): FontPlatform {
  if (typeof navigator === 'undefined') return 'mac';
  const platformText = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
  if (platformText.includes('win')) return 'windows';
  return 'mac';
}

export function getFontFamilyOptionsForPlatform(platform: FontPlatform = getFontPlatform()): FontFamilyOption[] {
  return fontFamilyOptions.filter((item) => {
    const platforms = item.platforms as readonly FontPlatformScope[];
    return platforms.includes('all') || platforms.includes(platform);
  });
}
