import { useLayoutEffect, useMemo, useRef } from 'react';
import { isDesignPrototypeBoard, type DesignDocument } from '../../contracts/document.js';
import type { DesignScene } from '../design-layout.js';
import { designPrototypeBoardFor } from '../prototype/design-prototype.js';

export function useDesignBoardSelection(document: DesignDocument, scene: DesignScene, ids: readonly string[]) {
  const groups = useMemo(() => document.alternatives?.map((group) => ({
    ...group, boardIds: group.boardIds.filter((id) => scene[id]?.visible),
  })).filter(({ boardIds }) => boardIds.length) ?? [], [document.alternatives, scene]);

  // A layer pick still belongs to the inspector and chat. Only review acts on its owning board.
  const root = ids.length ? designPrototypeBoardFor(ids[0], scene) : undefined;
  const candidate = root ? groups.find(({ boardIds }) => boardIds.includes(root)) : undefined;
  const group = candidate && ids.every((id) => designPrototypeBoardFor(id, scene) === root) ? candidate : undefined;
  const direct = root && ids.length === 1 && ids[0] === root && scene[root].visible && isDesignPrototypeBoard(document.nodes[root]);
  const board = group || direct ? root : undefined;
  const target = ids.length === 1 && document.nodes[ids[0]] && scene[ids[0]]?.visible && !scene[ids[0]].locked ? ids[0] : undefined;
  const base = root && isDesignPrototypeBoard(document.nodes[root]) && !scene[root].locked ? root : undefined;
  const recent = useRef<string>();
  useLayoutEffect(() => {
    if (group) recent.current = board;
  }, [board, group]);

  // Clearing the selection removes the adoption target. Restore one only on an explicit overview click.
  function overview() {
    if (group) return { ids: group.boardIds };
    const last = recent.current;
    const previous = last && groups.find(({ boardIds }) => boardIds.includes(last));
    if (previous) return { ids: previous.boardIds, select: last };
    const latest = groups.at(-1);
    if (!latest) return;
    const { boardIds, adoptedId } = latest;
    return { ids: boardIds, select: adoptedId && boardIds.includes(adoptedId) ? adoptedId : boardIds[0] };
  }
  return { board, group, target, base, overview: groups.length ? overview : undefined };
}
