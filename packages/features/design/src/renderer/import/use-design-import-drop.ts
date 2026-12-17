import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { RendererTranslate } from '@setsuna-desktop/feature-core/renderer';
import { useToast } from '@setsuna-desktop/renderer-ui';
import { designImportSource, type DesignImportSource } from './design-import.js';

export function useDesignImportDrop(visible: boolean, open: (source: DesignImportSource) => void, t: RendererTranslate) {
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const toast = useToast();
  const reset = useCallback(() => {
    depth.current = 0;
    setActive(false);
  }, []);

  useEffect(() => {
    if (!active) return;
    if (!visible) return reset();
    window.addEventListener('drop', reset, true);
    window.addEventListener('dragend', reset, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('drop', reset, true);
      window.removeEventListener('dragend', reset, true);
      window.removeEventListener('blur', reset);
    };
  }, [active, visible, reset]);

  // Native drags expose the file names only during drop.
  function accept(event: DragEvent<HTMLElement>) {
    if (!visible || !event.dataTransfer.types.includes('Files')) return false;
    event.preventDefault();
    return true;
  }

  const handlers = {
    onDragEnter(event: DragEvent<HTMLElement>) {
      if (!accept(event)) return;
      depth.current += 1;
      setActive(true);
    },
    onDragOver(event: DragEvent<HTMLElement>) {
      if (!accept(event)) return;
      event.dataTransfer.dropEffect = 'copy';
      setActive(true);
    },
    onDragLeave() {
      // Moving between a thumbnail and its children also fires dragleave.
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setActive(false);
    },
    onDrop(event: DragEvent<HTMLElement>) {
      if (!accept(event)) return;
      event.stopPropagation();
      reset();
      for (const file of event.dataTransfer.files) {
        const source = designImportSource(file);
        if (source) return open(source);
      }
      toast.error(t('feature.design.catalog.unsupportedImport'));
    },
  };
  return { active: visible && active, handlers };
}
