import type * as Sketch from '@sketch-hq/sketch-file-format-ts/dist/cjs/types.js';
import { strToU8, zip, type AsyncZippable } from 'fflate';
import { MAX_WORKSPACE_IMAGE_BYTES } from '@setsuna-desktop/contracts';
import { maxDesignSketchExportBytes, type DesignSketchExport } from '../../../contracts/design-export.js';
import { maxDesignPackagePreviewEntries } from '../../../contracts/design-package.js';
import type { LoadDesignImage } from '../../design-images.js';
import type { DesignExportSelection } from '../design-export-scene.js';
import { buildSketchPage } from './sketch-layer.js';
import { sketchId, type SketchImageAsset } from './sketch-style.js';

// Write the public artboard-based file format. Newer Sketch versions migrate it on open.
const fileVersion = { version: 123, compatibilityVersion: 99, appVersion: '63.1', build: 92452,
  app: 'com.bohemiancoding.sketch3' as Sketch.BundleId.PublicRelease, variant: 'NONAPPSTORE', commit: '6896e2bfdb0a2a03f745e4054a8c5fc58565f9f1' } as const;

export async function renderSketchArchive(selection: DesignExportSelection, title: string, name: string,
  loadImage: LoadDesignImage, signal: AbortSignal): Promise<DesignSketchExport> {
  const files: AsyncZippable = {};
  let total = 0;
  function add(name: string, data: Uint8Array, bitmap = false) {
    total += data.byteLength;
    if (total > maxDesignSketchExportBytes) throw new Error('The Sketch export is too large.');
    files[name] = bitmap ? [data, { level: 0 }] : data;
  }
  const images = new Map<string, SketchImageAsset>();
  for (const asset of sketchImagePaths(selection)) {
    signal.throwIfAborted();
    const image = await loadImage(asset, { fresh: true });
    const { extension, data } = await imageBytes(image);
    const path = `images/${sketchId()}.${extension}`;
    add(path, data, true);
    images.set(asset, { width: image.naturalWidth, height: image.naturalHeight,
      ref: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: path } });
  }
  const { default: paper } = await import('paper');
  signal.throwIfAborted();
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  scope.settings.insertItems = false;
  scope.view.autoUpdate = false;
  let page: Sketch.Page;
  try { page = buildSketchPage(scope, selection, title, images); }
  finally { scope.remove(); }
  const pagePath = `pages/${page.do_objectID}`;
  const imageRefs = Array.from(images.values(), ({ ref }) => ref);
  const document: Sketch.Document = {
    _class: 'document', do_objectID: sketchId(), colorSpace: 1, currentPageIndex: 0,
    assets: { _class: 'assetCollection', do_objectID: sketchId(), colorAssets: [], gradientAssets: [],
      images: imageRefs, colors: [], gradients: [], exportPresets: [] },
    foreignLayerStyles: [], foreignSymbols: [], foreignTextStyles: [], perDocumentLibraries: [],
    layerStyles: { _class: 'sharedStyleContainer', objects: [] }, layerTextStyles: { _class: 'sharedTextStyleContainer', objects: [] },
    pages: [{ _class: 'MSJSONFileReference', _ref_class: 'MSImmutablePage', _ref: pagePath }],
  };
  const artboards = Object.fromEntries(page.layers.flatMap((layer) => layer._class === 'artboard' ? [[layer.do_objectID, { name: layer.name }]] : []));
  const meta: Sketch.Meta = { ...fileVersion, created: fileVersion, autosaved: 0, saveHistory: [`${fileVersion.variant}.${fileVersion.build}`],
    pagesAndArtboards: { [page.do_objectID]: { name: page.name, artboards } } };
  const user: Sketch.User = { document: { pageListHeight: 85, pageListCollapsed: 0 },
    [page.do_objectID]: { scrollOrigin: '{0, 0}', zoomValue: 1 } };
  const json = (name: string, value: unknown) => add(name, strToU8(JSON.stringify(value)));
  json('document.json', document);
  json('meta.json', meta);
  json('user.json', user);
  json(`${pagePath}.json`, page);
  const entries = ['document.json', 'meta.json', 'user.json', `${pagePath}.json`, ...imageRefs.map((image) => image._ref)];
  const bytes = await zipSketch(files, signal);
  if (bytes.byteLength > maxDesignSketchExportBytes) throw new Error('The Sketch export is too large.');
  return { kind: 'sketch', name, bytes,
    archive: { entries: entries.slice(0, maxDesignPackagePreviewEntries), remaining: Math.max(0, entries.length - maxDesignPackagePreviewEntries) } };
}

function sketchImagePaths({ document, ids }: DesignExportSelection) {
  const paths = new Set<string>();
  function visit(id: string) {
    const node = document.nodes[id];
    if (node.kind === 'image') paths.add(node.assetPath);
    else for (const fill of node.fills ?? []) if (fill.image && !fill.shader) paths.add(fill.image.assetPath);
    if (node.kind === 'frame') node.childIds.forEach(visit);
  }
  ids.forEach(visit);
  return paths;
}

async function imageBytes(image: HTMLImageElement) {
  const original = /^data:image\/(png|jpeg);base64,([a-z0-9+/=]+)$/iu.exec(image.src);
  if (original) return { extension: original[1].toLowerCase() === 'jpeg' ? 'jpg' : 'png', data: Uint8Array.from(atob(original[2]), (char) => char.charCodeAt(0)) };

  // Sketch stores bitmap fills. Convert other decodable image formats to a bounded PNG.
  const { naturalWidth, naturalHeight } = image;
  const scale = Math.min(1, Math.sqrt((MAX_WORKSPACE_IMAGE_BYTES / 5) / (naturalWidth * naturalHeight)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(naturalWidth * scale));
  canvas.height = Math.max(1, Math.floor(naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A Sketch image could not be encoded.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png || png.size > MAX_WORKSPACE_IMAGE_BYTES) throw new Error('A Sketch image could not be encoded.');
  return { extension: 'png', data: new Uint8Array(await png.arrayBuffer()) };
}

function zipSketch(files: AsyncZippable, signal: AbortSignal): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => { terminate(); reject(signal.reason); };
    const terminate = zip(files, (error, bytes) => {
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(bytes);
    });
    signal.addEventListener('abort', abort, { once: true });
  });
}
