import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { designFileKey, type DesignDocument, type DesignDocumentRef, type DesignNode } from '../../contracts/index.js';
import { designSelectionMentionText } from '../../contracts/design-selection-mention.js';
import type { DesignScene } from '../design-layout.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';
import type { useDesignBoardSelection } from './use-design-board-selection.js';

export type DesignReview = Readonly<{
  ref: DesignDocumentRef;
  canSend: boolean;
  saving: boolean;
  canImplement: boolean;
  selection: ReturnType<typeof useDesignBoardSelection>;
  send(input: string): Promise<boolean>;
  adopt(boardId: string, adopted: boolean): Promise<boolean>;
}>;

export type ReviewContext = Pick<DesignReview, 'ref' | 'send'> & { document: DesignDocument; scene: DesignScene };

export function reviewLayerName(node: DesignNode, t: RendererTranslate) {
  return node.name || (node.kind === 'text' && node.text.trim().split('\n', 1)[0])
    || t(`feature.design.${node.kind === 'vector' ? node.geometry.kind : node.kind}`);
}

export function reviewKey({ document, ref }: ReviewContext) {
  return JSON.stringify([designFileKey(ref), document.documentId]);
}

export function reviewMention({ document, ref, scene }: ReviewContext, id: string) {
  const boardId = designPrototypeBoardFor(id, scene);
  const node = document.nodes[id];
  return designSelectionMentionText({ ref, documentId: document.documentId, ids: [id],
    boards: boardId && document.nodes[boardId]?.kind === 'frame' ? [boardId] : [],
    label: node.name || (node.kind === 'text' && node.text) || node.kind });
}
