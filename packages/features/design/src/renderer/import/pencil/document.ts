import { designDocumentVersion } from '../../../contracts/document.js';
import { parsePencilLayers } from '../../../contracts/pencil/document.js';
import type { DesignFontClient } from '../../client.js';
import { fitPenOverlays } from './overlay-layout.js';

export async function importPencilLayers(source: string, fonts?: Pick<DesignFontClient, 'list' | 'read'>) {
  const layers = await parsePencilLayers(source);
  const nodes = await fitPenOverlays({ schemaVersion: designDocumentVersion, documentId: 'pen-import', ...layers }, fonts);
  return { ...layers, nodes };
}
