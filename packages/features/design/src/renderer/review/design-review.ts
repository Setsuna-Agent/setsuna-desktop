import type { MessagePatch, RuntimeEditorContext, SendTurnInput } from '@setsuna-desktop/contracts';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import type { ReactNode } from 'react';
import { designFileKey, type DesignDocument, type DesignDocumentRef, type DesignNode } from '../../contracts/index.js';
import { designSelectionMentionText, type DesignSelectionReference } from '../../contracts/design-selection-mention.js';
import type { DesignScene } from '../design-layout.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';
import type { useDesignBoardSelection } from './use-design-board-selection.js';

type RefinementInput = MessagePatch & Pick<SendTurnInput, 'modelSelection' | 'thinking' | 'thinkingEffort'>;
export type RefinementRequest = {
  targets: readonly string[];
  editorContext: RuntimeEditorContext;
  options?: Omit<RefinementInput, 'content'>;
};

export type DesignRefinementInputProps = {
  busy: boolean;
  allowVariants: boolean;
  onCancel(): void;
  onSubmit(input: RefinementInput, variants: boolean): Promise<boolean>;
};

export type DesignFeedback = {
  send(input: string, refinement?: RefinementRequest): Promise<boolean>;
  renderRefinement?(props: DesignRefinementInputProps): ReactNode;
};

export type DesignReview = Readonly<DesignFeedback & {
  ref: DesignDocumentRef;
  canSend: boolean;
  saving: boolean;
  canImplement: boolean;
  selection: ReturnType<typeof useDesignBoardSelection>;
  refining?: readonly string[];
  adopt(boardId: string, adopted: boolean): Promise<boolean>;
}>;

export type ReviewContext = DesignFeedback & { ref: DesignDocumentRef; document: DesignDocument; scene: DesignScene };

export function reviewLayerName(node: DesignNode, t: RendererTranslate) {
  return node.name || (node.kind === 'text' && node.text.trim().split('\n', 1)[0])
    || t(`feature.design.${node.kind === 'vector' ? node.geometry.kind : node.kind}`);
}

export function reviewKey({ document, ref }: ReviewContext) {
  return JSON.stringify([designFileKey(ref), document.documentId]);
}

export function selectionLabel(first: string, count: number) {
  return count > 1 ? `${first} +${count - 1}` : first;
}

export function designSelectionReference({ document, ref, scene }: Pick<ReviewContext, 'document' | 'ref' | 'scene'>,
  ids: readonly string[]): DesignSelectionReference {
  const boards = new Set<string>();
  for (const id of ids) {
    const root = designPrototypeBoardFor(id, scene);
    if (root && document.nodes[root]?.kind === 'frame') boards.add(root);
  }
  const first = document.nodes[ids[0]];
  const name = first.name || (first.kind === 'text' && first.text) || first.kind;
  return { ref, documentId: document.documentId, boards: [...boards], ids, label: selectionLabel(name, ids.length) };
}

export function reviewMention(context: ReviewContext, target: string | readonly string[], base?: string) {
  const ids = typeof target === 'string' ? [target] : target;
  const selection = designSelectionReference(context, ids);
  return designSelectionMentionText(base && !ids.includes(base) ? { ...selection, ids: [base, ...ids] } : selection);
}
