import type * as Sketch from '@sketch-hq/sketch-file-format-ts/dist/cjs/types.js';
import { strToU8 } from 'fflate';
import { archiveImageBytes, createDesignArchive, createExportVectorScope } from '../design-archive.js';
import type { DesignSketchExport } from '../../../contracts/design-export.js';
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
  const { add, finish } = createDesignArchive(signal);
  const images = new Map<string, SketchImageAsset>();
  for (const asset of sketchImagePaths(selection)) {
    signal.throwIfAborted();
    const image = await loadImage(asset, { fresh: true });
    const { extension, data } = await archiveImageBytes(image);
    const path = `images/${sketchId()}.${extension}`;
    add(path, data, true);
    images.set(asset, { width: image.naturalWidth, height: image.naturalHeight,
      ref: { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: path } });
  }
  const scope = await createExportVectorScope(signal);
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
  const bytes = await finish();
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
