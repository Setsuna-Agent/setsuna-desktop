import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { createFeaturePackageSourceAliases } from './scripts/feature-package-aliases.js';

const rootDir = dirname(fileURLToPath(import.meta.url));

export const testFileGlobs = [
  'apps/**/test/**/*.test.{ts,tsx}',
  'packages/**/test/**/*.test.{ts,tsx}',
  'scripts/test/**/*.test.ts',
];

export const baseExcludeGlobs = [
  'node_modules/**',
  '**/node_modules/**',
  'dist/**',
  '**/dist/**',
  'release-artifacts/**',
  'release-upload/**',
  'release-logs/**',
];

// 集成测试按目录归类，新增套件无需再同步维护一份易遗漏的文件清单。
export const integrationTestGlobs = [
  'apps/**/test/integration/**/*.test.{ts,tsx}',
  'packages/**/test/integration/**/*.test.{ts,tsx}',
];

type VitestTestConfig = NonNullable<Parameters<typeof defineConfig>[0]['test']>;

export function createVitestConfig(test: VitestTestConfig = {}) {
  const { include, exclude, ...testOptions } = test;

  return defineConfig({
    plugins: [react()],
    resolve: {
      alias: {
        '@renderer': resolve(rootDir, 'apps/desktop/renderer/src'),
        '@setsuna-desktop/contracts': resolve(rootDir, 'packages/contracts/src/index.ts'),
        '@setsuna-desktop/feature-core': resolve(rootDir, 'packages/feature-core/src'),
        '@setsuna-desktop/renderer-contracts': resolve(rootDir, 'packages/renderer-contracts/src'),
        '@setsuna-desktop/renderer-ui/theme.css?raw': resolve(rootDir, 'packages/renderer-ui/src/styles/theme.css?raw'),
        '@setsuna-desktop/renderer-ui/theme.css': resolve(rootDir, 'packages/renderer-ui/src/styles/theme.css'),
        '@setsuna-desktop/renderer-ui/color': resolve(rootDir, 'packages/renderer-ui/src/color-picker/color.ts'),
        '@setsuna-desktop/renderer-ui/pointer-drag': resolve(rootDir, 'packages/renderer-ui/src/drag/track-pointer-drag.ts'),
        '@setsuna-desktop/renderer-ui/openui-theme': resolve(rootDir, 'packages/renderer-ui/src/openui-theme.ts'),
        '@setsuna-desktop/renderer-ui': resolve(rootDir, 'packages/renderer-ui/src/index.ts'),
        ...createFeaturePackageSourceAliases(rootDir),
      },
    },
    test: {
      environment: 'node',
      setupFiles: [resolve(rootDir, 'scripts/test/setup-happy-dom.ts')],
      environmentOptions: {
        happyDOM: {
          // Bridge fixtures need a frame window for their synthetic messages.
          settings: { enableIframePageLoading: true, navigation: { disableChildFrameNavigation: true } },
        },
      },
      include: include ?? testFileGlobs,
      exclude: exclude ?? baseExcludeGlobs,
      ...testOptions,
    },
  });
}
