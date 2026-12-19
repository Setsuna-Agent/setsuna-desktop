import { zip, type AsyncZippable } from 'fflate';
import { MAX_WORKSPACE_IMAGE_BYTES } from '@setsuna-desktop/contracts';
import { maxDesignArchiveExportBytes } from '../../contracts/design-export.js';

export async function createExportVectorScope(signal: AbortSignal) {
  const { default: paper } = await import('paper');
  signal.throwIfAborted();
  const scope = new paper.PaperScope();
  scope.setup(new scope.Size(1, 1));
  scope.settings.insertItems = false;
  scope.view.autoUpdate = false;
  return scope;
}

export function createDesignArchive(signal: AbortSignal) {
  const files: AsyncZippable = {};
  let total = 0;
  function add(name: string, data: Uint8Array, bitmap = false) {
    total += data.byteLength;
    if (total > maxDesignArchiveExportBytes) throw new Error('The design export is too large.');
    files[name] = bitmap ? [data, { level: 0 }] : data;
  }
  return { add, async finish() {
    const bytes = await zipFiles(files, signal);
    if (bytes.byteLength > maxDesignArchiveExportBytes) throw new Error('The design export is too large.');
    return bytes;
  } };
}

export async function archiveImageBytes(image: HTMLImageElement) {
  const original = /^data:image\/(png|jpeg);base64,([a-z0-9+/=]+)$/iu.exec(image.src);
  if (original) return { extension: original[1].toLowerCase() === 'jpeg' ? 'jpg' : 'png', data: Uint8Array.from(atob(original[2]), (char) => char.charCodeAt(0)) };

  // Both archive formats keep PNG and JPEG sources intact. Bound the conversion of other formats.
  const { naturalWidth, naturalHeight } = image;
  const scale = Math.min(1, Math.sqrt((MAX_WORKSPACE_IMAGE_BYTES / 5) / (naturalWidth * naturalHeight)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(naturalWidth * scale));
  canvas.height = Math.max(1, Math.floor(naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A design image could not be encoded.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!png || png.size > MAX_WORKSPACE_IMAGE_BYTES) throw new Error('A design image could not be encoded.');
  return { extension: 'png', data: new Uint8Array(await png.arrayBuffer()) };
}

function zipFiles(files: AsyncZippable, signal: AbortSignal): Promise<Uint8Array> {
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
