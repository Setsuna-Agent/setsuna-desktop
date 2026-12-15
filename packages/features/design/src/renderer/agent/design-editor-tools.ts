import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { designFontFamilies, type DesignDocumentRef } from '../../contracts/index.js';
import type { DesignClient } from '../client.js';
import type { DesignCanvasSetting, DesignCanvasSettings } from '../context/design-canvas-settings.js';
import { copyDesignBranches } from '../context/design-layer-clipboard.js';
import { orderDesignBranches } from '../design-canvas-edits.js';
import { unionBounds } from '../design-geometry.js';
import type { DesignCanvasHandle } from '../DesignCanvas.js';
import type { DesignScriptResults } from '../canvas/design-script-layers.js';
import { designComponentDefinitions } from '../components/design-library.js';
import { designLibraryVariableCollections, designStyleChoices } from '../components/design-library-resources.js';
import type { DesignExportRequest } from '../export/use-design-exports.js';
import { mergeDesignFontCatalog } from '../text/design-bundled-fonts.js';
import { loadDesignLucideCatalog } from '../vectors/design-lucide-catalog.js';
import type { DesignCommandContext } from './design-command.js';
import { designResourcePage, designSourcePage, maxDesignTaskResultChars } from '../../contracts/design-task.js';

export type DesignEditorTools = {
  client: DesignClient; ref: DesignDocumentRef; scripts: DesignScriptResults;
  translate: RendererTranslate;
  settings: DesignCanvasSettings; toggleSetting(key: DesignCanvasSetting): void;
  canvas(): DesignCanvasHandle | null; select(ids: readonly string[]): void;
  deliver(ids: readonly string[], request: DesignExportRequest, signal: AbortSignal, networkAccess: boolean): Promise<boolean | { html: string }>;
};

export function textArg(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Expected ' + field + '.');
  return value;
}
type Args = Record<string, unknown>;
export async function readDesignResources(view: DesignCommandContext, editor: DesignEditorTools, args: Args, signal: AbortSignal) {
  const { document, resources } = view;
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  let values: unknown[];
  switch (args.kind) {
    case 'styles': values = Object.entries(designStyleChoices(document, resources) ?? {}); break;
    case 'collections': values = designLibraryVariableCollections(document, resources); break;
    case 'components': values = designComponentDefinitions(document, resources).map(({ id, node }) => ({ id, name: node.name, set: node.componentSet, variant: node.variantName })); break;
    case 'libraries': values = Object.entries(document.libraries ?? {}); break;
    case 'boards': values = document.rootIds.filter((id) => document.nodes[id].kind === 'frame').map((id) => ({ id, name: document.nodes[id].name })); break;
    case 'fonts': values = [...designFontFamilies, ...mergeDesignFontCatalog(await editor.client.fonts.list(signal))]; break;
    case 'images': values = [...await editor.client.assets.search(editor.ref, query)]; break;
    case 'documents': values = [...await editor.client.list(editor.ref, signal)]; break;
    case 'brushes': {
      const { drawingPresets } = await import('../canvas/design-drawing.js');
      values = Object.entries(drawingPresets);
      break;
    }
    case 'scripts': values = (await import('../canvas/design-script-presets.js')).designScriptPresets.map(({ name }) => name); break;
    case 'shaders': values = (await import('../shaders/design-shader-presets.js')).designShaderPresets.map(({ name }) => name); break;
    case 'devices': values = [...editor.client.assets.webPreview?.devices ?? []]; break;
    case 'icons': values = Object.keys(await loadDesignLucideCatalog()); break;
    default: throw new Error('Unknown resource collection.');
  }
  let filtered = values;
  if (query && args.kind === 'icons') {
    const names = values.filter((item): item is string => typeof item === 'string');
    filtered = args.exact === true ? names.filter((name) => name === query)
      : [...names.filter((name) => name === query), ...names.filter((name) => name !== query && name.includes(query))];
  }
  return designResourcePage(filtered, args);
}

export async function importDesignResource(editor: DesignEditorTools, args: Args, signal: AbortSignal) {
  const { client, ref } = editor;
  if (args.action === 'linkedImage') {
    const url = textArg(args.url, 'HTTPS image URL');
    if (!/^https:\/\//iu.test(url)) throw new Error('Expected an HTTPS image URL.');
    const { importLocalDesignImage } = await import('../design-images.js');
    return importLocalDesignImage(await client.assets.readLinkedImage(url, signal), { ref, store: client.importImage, signal, translate: editor.translate });
  }
  const name = textArg(args.name, 'asset name');
  if (args.action === 'image') return client.importImage({ ref, name, base64: textArg(args.base64, 'image bytes') }, signal);
  const presets = args.action === 'script' && args.source === undefined ? (await import('../canvas/design-script-presets.js')).designScriptPresets
    : args.action === 'shader' && args.source === undefined ? (await import('../shaders/design-shader-presets.js')).designShaderPresets : [];
  const source = textArg(args.source ?? presets.find((preset) => preset.name === name)?.source, 'source or installed preset');
  if (args.action === 'script') return client.importScript({ ref, name, source }, signal);
  if (args.action === 'shader') return client.importShader({ ref, name, source }, signal);
  throw new Error('Unknown design asset operation.');
}

// Each participant can resume its latest large export. Rendering a second time can change embedded assets and nonces.
export function createDesignTaskExporter() {
  let snapshot: { id: string; scope: string; html: string } | undefined;
  return async (view: DesignCommandContext, editor: DesignEditorTools, ids: readonly string[], args: Args,
    signal: AbortSignal, networkAccess: boolean, revision: string) => {
    const scope = JSON.stringify([revision, ids, args.format, networkAccess]);
    const offset = args.offset ?? 0;
    let warning: string | undefined;
    if (args.exportId !== undefined || offset !== 0) {
      if (args.action !== 'return' || !snapshot || snapshot.id !== args.exportId || snapshot.scope !== scope) {
        throw new Error('HTML export expired or targets changed. Start a new return export without exportId or offset.');
      }
    } else {
      const reply = await deliverDesignExport(view, editor, ids, args, signal, networkAccess);
      if (reply.html === undefined) return reply;
      snapshot = undefined;
      if (reply.html.length <= maxDesignTaskResultChars && JSON.stringify(reply).length <= maxDesignTaskResultChars) return reply;
      warning = reply.warning;
      snapshot = { id: crypto.randomUUID(), scope, html: reply.html };
    }
    if (typeof offset !== 'number') throw new Error('Expected a numeric HTML export offset.');
    const page = designSourcePage(snapshot.html, offset, 180_000, maxDesignTaskResultChars - 512);
    return { exported: !warning, warning, exportId: snapshot.id, totalChars: snapshot.html.length, nextOffset: page.nextOffset, html: page.content };
  };
}

async function deliverDesignExport(view: DesignCommandContext, editor: DesignEditorTools, ids: readonly string[], args: Args, signal: AbortSignal, networkAccess: boolean) {
  if (args.format === 'layers' && args.action === 'copy') {
    const bounds = unionBounds(ids.map((id) => view.scene[id].paintBounds));
    if (!bounds) throw new Error('Choose layers to copy.');
    const content = copyDesignBranches(editor.ref, view.projected, view.scene, orderDesignBranches(view.projected, ids), bounds, view.document);
    signal.throwIfAborted();
    await editor.client.assets.output.copyDesignLayers(content);
    return { exported: true };
  }
  const result = await editor.deliver(ids, exportRequest(args), signal, networkAccess);
  if (typeof result === 'boolean') return { exported: result };
  signal.throwIfAborted();
  // Keep the generated HTML until delivery succeeds so a clipboard error never triggers a second render.
  let warning: string | undefined;
  if (args.action === 'copy') {
    try {
      await editor.client.assets.output.copyText(result.html);
      return { exported: true };
    } catch {
      signal.throwIfAborted();
      warning = 'Clipboard write failed. Returning the generated HTML instead.';
    }
  }
  return { exported: !warning, html: result.html, warning };
}

function exportRequest(args: Args): DesignExportRequest {
  const { action, format } = args;
  if (format === 'html' || format === 'html-tailwind') {
    if (action === 'copy' || action === 'return') return { kind: 'code', format, action: 'return' };
    if (action === 'save') return { kind: 'code', format, action };
  }
  if (action !== 'copy' && action !== 'save') throw new Error('Use copy or save. Only HTML supports return.');
  if (format === 'svg' && action === 'save') return { kind: 'svg', action };
  const scale = args.scale ?? 1;
  if (format === 'png' && (scale === 1 || scale === 2 || scale === 3)) return { kind: 'image', action, scale };
  throw new Error('Unsupported design export.');
}
