import { useCallback, useState } from 'react';

export function useReviewCommentSnapshot<T>(latest: T, scope: string) {
  const [retained, setRetained] = useState<{ scope: string; snapshot: T; editors: number } | null>(null);
  const snapshot = retained?.scope === scope ? retained.snapshot : latest;

  // A Git refresh can remove the entire file card. Keep this source's file list and line anchors until its last editor closes.
  const retainSnapshot = useCallback(() => {
    setRetained((current) => current?.scope === scope
      ? { ...current, editors: current.editors + 1 }
      : { scope, snapshot, editors: 1 });
    return () => setRetained((current) => {
      if (current?.scope !== scope) return current;
      return current.editors === 1 ? null : { ...current, editors: current.editors - 1 };
    });
  }, [scope, snapshot]);

  return { snapshot, retainSnapshot };
}
