import { designImageFileExtensions, type DesignDocument, type DesignDocumentRef, type DesignEdit } from '../contracts/index.js';
import { applyDesignOperations } from '../contracts/apply-design-edits.js';
import type { DesignTrialReplay } from '../contracts/design-task.js';
import { designDocumentAssetPaths, designNodeAssetPaths } from '../contracts/design-image-references.js';
import type { DesignDocumentService } from './design-document-service.js';

/** A shared storage directory can contain unrelated drafts. Its files become available
 * through this draft, an explicitly linked library, or a successful import into this canvas. */
export class ChatDesignAssets {
  constructor(private readonly ref: DesignDocumentRef, private readonly documents: Pick<DesignDocumentService, 'read' | 'withSnapshot'>) {}

  async images(document: DesignDocument, signal: AbortSignal, unused?: { revision: string; trial?: DesignTrialReplay; pageId?: string }) {
    const paths = await this.referenced(document, true, signal);
    // Keep saved references, but count only surviving trial layers. Replaced images
    // may still be needed for replay, so this query never authorizes deletion.
    if (unused?.trial?.edits.length && unused.trial.revision === unused.revision) {
      const { trial, pageId } = unused;
      const candidate = applyDesignOperations(document, trial.edits, trial.operationSizes, pageId);
      for (const path of designDocumentAssetPaths(candidate, true)) paths.add(path);
    }
    const imported = await this.imports(document.documentId, signal, path => !paths.has(path)
      && designImageFileExtensions.some(extension => path.endsWith('.' + extension)), unused?.revision);
    return (unused ? [...imported] : [...paths, ...imported]).sort();
  }

  async check(document: DesignDocument, edits: readonly DesignEdit[], signal: AbortSignal) {
    const requested = new Set<string>();
    for (const edit of edits) {
      if ('node' in edit) {
        for (const path of designNodeAssetPaths(edit.node)) requested.add(path);
      }
    }
    if (!requested.size) return;
    const available = await this.referenced(document, false, signal, requested);
    for (const path of available) requested.delete(path);
    if (!requested.size) return;
    const imported = await this.imports(document.documentId, signal, path => requested.has(path));
    for (const path of imported) requested.delete(path);
    if (requested.size) throw new Error('Import this asset into the draft before referencing it.');
  }

  private imports(documentId: string, signal: AbortSignal, accept: (path: string) => boolean, revision?: string) {
    return this.documents.withSnapshot(this.ref, signal, ({ document, revision: current }, file) => {
      if (document.documentId !== documentId || (revision !== undefined && current !== revision)) throw new Error('Design document changed.');
      return file.importedAssets?.(documentId, accept) ?? [];
    });
  }

  private async referenced(document: DesignDocument, imagesOnly: boolean, signal: AbortSignal, needed?: ReadonlySet<string>) {
    const paths = new Set(designDocumentAssetPaths(document, imagesOnly));
    const seen = new Set([document.documentId]);
    const links = Object.entries(document.libraries ?? {});
    for (let i = 0; i < links.length; i++) {
      if (needed && [...needed].every((path) => paths.has(path))) break;
      signal.throwIfAborted();
      const [id, path] = links[i];
      if (seen.has(id)) continue;
      const library = await this.documents.read({ ...this.ref, path }, signal).catch(() => undefined);
      signal.throwIfAborted();
      if (library?.document.documentId !== id) continue;
      seen.add(id);
      for (const asset of designDocumentAssetPaths(library.document, imagesOnly)) paths.add(asset);
      links.push(...Object.entries(library.document.libraries ?? {}));
    }
    return paths;
  }
}
