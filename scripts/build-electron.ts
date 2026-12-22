import { build, type BuildOptions } from 'esbuild';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
// @ts-expect-error Native build helpers are ESM scripts.
import { buildMacComputerHelper } from './build-computer-use-mac.mjs';
// @ts-expect-error Native build helpers are ESM scripts.
import { buildWindowsComputerHelper } from './build-computer-use-windows.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const electronMainExternals = [
  'electron',
  'node-pty',
  // These packages reach CommonJS modules that require Node built-ins. Bundling
  // them into the ESM main entry turns those calls into esbuild's unsupported
  // dynamic-require shim, so Electron must load them as regular dependencies.
  'proxy-chain',
  'undici',
];
// Paper's optional jsdom adapter is unused by headless Sketch vector conversion.
export const runtimeExternals = ['node-pty', 'sharp', 'jsdom'];

const runtimeImportMetaUrlIdentifier = '__setsunaRuntimeModuleUrl';

export function createRuntimeBuildOptions(projectRoot: string): BuildOptions[] {
  return [
    {
      entryPoints: [resolve(projectRoot, 'packages/desktop-runtime/src/cli.ts')],
      outfile: resolve(projectRoot, 'dist/runtime/cli.cjs'),
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      sourcemap: true,
      // The runtime bundle is CommonJS, so preserve a usable module URL for
      // resolving the separately emitted extension worker beside cli.cjs.
      banner: {
        js: `const ${runtimeImportMetaUrlIdentifier} = require('node:url').pathToFileURL(__filename).href;`,
      },
      define: {
        'import.meta.url': runtimeImportMetaUrlIdentifier,
      },
      // node-pty 和 sharp 从包目录加载平台原生模块，必须保留安装后的依赖树。
      external: runtimeExternals,
    },
    {
      entryPoints: ['shadcn-ui', 'beui'].map((id) =>
        resolve(projectRoot, 'packages/features/design/src/resources/design-libraries', `${id}.design.json`)),
      outdir: resolve(projectRoot, 'dist/resources/design-libraries'),
      loader: { '.json': 'copy' },
    },
    {
      entryPoints: [resolve(projectRoot, 'packages/desktop-runtime/src/extensions/extension-worker-entry.ts')],
      outfile: resolve(projectRoot, 'dist/runtime/extension-worker-entry.js'),
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'esm',
      sourcemap: true,
    },
    {
      entryPoints: [resolve(projectRoot, 'packages/desktop-runtime/src/adapters/plugin-app/build-worker.ts')],
      outfile: resolve(projectRoot, 'dist/runtime/plugin-app-build-worker.js'),
      bundle: true, platform: 'node', target: 'node22', format: 'esm', sourcemap: true, external: ['vite'],
    },
    {
      // The Office Node loader resolves its parsers beside import.meta.url.
      entryPoints: [
        resolve(projectRoot, 'packages/desktop-runtime/src/adapters/artifact-preview/artifact-preview-worker.ts'),
        ...['pptx', 'docx', 'xlsx'].map(format => resolve(projectRoot, 'node_modules/@silurus/ooxml/dist', `${format}_parser_bg.wasm`)),
      ],
      outdir: resolve(projectRoot, 'dist/runtime'), entryNames: '[name]',
      loader: { '.wasm': 'copy' }, outExtension: { '.js': '.mjs' },
      bundle: true, platform: 'node', target: 'node22', format: 'esm', external: ['@napi-rs/canvas', 'sharp'],
    },
    {
      entryPoints: [resolve(projectRoot, 'packages/desktop-runtime/src/adapters/tool-program/quickjs-worker.ts')],
      outfile: resolve(projectRoot, 'dist/runtime/tool-program-worker.cjs'),
      bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true,
    },
  ];
}

export function createScreenshotEditorBuildOptions(projectRoot: string): BuildOptions {
  const source = resolve(projectRoot, 'apps/desktop/renderer/src/screenshot');
  const queries = resolve(projectRoot, 'apps/desktop/main/src/screenshot/window-bounds');
  return {
    entryPoints: [resolve(source, 'editor.ts'), resolve(source, 'index.html'), resolve(queries, 'macos.jxa')],
    entryNames: '[name]',
    outdir: resolve(projectRoot, 'dist/electron/screenshot'), loader: { '.html': 'copy', '.jxa': 'copy' },
    tsconfig: resolve(projectRoot, 'tsconfig.renderer.json'),
    bundle: true, platform: 'browser', format: 'iife', target: 'es2022', minify: true,
  };
}

export function createElectronBuildOptions(projectRoot: string): BuildOptions[] {
  return [
    createScreenshotEditorBuildOptions(projectRoot),
    {
      entryPoints: [resolve(projectRoot, 'apps/desktop/main/src/index.ts')],
      outfile: resolve(projectRoot, 'dist/electron/main/index.js'),
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'esm',
      sourcemap: true,
      external: electronMainExternals,
    },
    {
      entryPoints: [resolve(projectRoot, 'apps/desktop/preload/src/index.ts')],
      outfile: resolve(projectRoot, 'dist/electron/preload/index.cjs'),
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'cjs',
      sourcemap: true,
      external: ['electron'],
    },
    {
      entryPoints: ['screenshot-editor', 'startup-splash'].map((entry) => resolve(projectRoot, `apps/desktop/preload/src/${entry}.ts`)),
      outdir: resolve(projectRoot, 'dist/electron/preload'),
      outExtension: { '.js': '.cjs' },
      bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['electron'],
    },
    {
      entryPoints: [resolve(projectRoot, 'packages/features/browser/src/preload/extension-actions.ts')],
      outfile: resolve(projectRoot, 'dist/electron/preload/browser-extensions.cjs'),
      bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['electron'],
    },
    {
      entryPoints: [resolve(projectRoot, 'packages/features/design/src/main/mcp/stdio-entry.ts')],
      outfile: resolve(projectRoot, 'dist/electron/design-mcp.cjs'),
      bundle: true, platform: 'node', target: 'node22', format: 'cjs',
    },
  ];
}

export async function buildWindowsScreenshotHelper(signal?: AbortSignal): Promise<void> {
  if (process.platform !== 'win32') return;
  const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  const source = resolve(rootDir, 'native/screenshot-windows/Screenshot.cs');
  const output = resolve(rootDir, 'dist/electron/screenshot/windows-snapshot.exe');
  const cached = await stat(output).catch(() => undefined);
  if (cached && cached.mtimeMs >= (await stat(source)).mtimeMs) return;
  await mkdir(dirname(output), { recursive: true });
  // The running app can request a screenshot while dev prepares the helper. Only expose a complete executable.
  const pending = `${output}.${randomUUID()}.exe`;
  try {
    await promisify(execFile)(compiler, ['/nologo', '/target:winexe', '/optimize+', '/platform:anycpu', '/reference:System.Drawing.dll',
      '/reference:System.Web.Extensions.dll', `/out:${pending}`, source], { signal, windowsHide: true });
    signal?.throwIfAborted();
    await rename(pending, output);
  } finally {
    await rm(pending, { force: true });
  }
}

export async function buildComputerUseHelper(): Promise<void> {
  if (process.platform === 'darwin') await buildMacComputerHelper();
  if (process.platform === 'win32') await buildWindowsComputerHelper();
}

export async function buildElectron(): Promise<void> {
  await Promise.all([
    buildComputerUseHelper(),
    buildWindowsScreenshotHelper(),
    ...createElectronBuildOptions(rootDir).map((options) => build(options)),
    ...createRuntimeBuildOptions(rootDir).map((options) => build(options)),
  ]);
}

const currentModulePath = fileURLToPath(import.meta.url);
const invokedScriptPath = process.argv[1] ? resolve(process.argv[1]) : null;

if (invokedScriptPath === currentModulePath) {
  await buildElectron();
}
