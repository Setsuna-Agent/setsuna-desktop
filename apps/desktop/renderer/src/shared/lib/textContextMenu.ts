import type { TextContextMenuTarget } from '@setsuna-desktop/renderer-contracts/workspace';
export type { TextContextMenuTarget } from '@setsuna-desktop/renderer-contracts/workspace';

const textInputTypes = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

/** Capture before the menu takes focus; native editing needs the original selection. */
export function captureTextContextMenuTarget(event: MouseEvent): TextContextMenuTarget | null {
  const path = event.composedPath();
  const target = path.find((node): node is HTMLElement => node instanceof HTMLElement);
  if (!target) return null;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return captureTextControl(target);

  const editor = target.closest<HTMLElement>('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
  if (!editor && target.closest('[role="menu"]')) return null;
  const editable = Boolean(editor && !editor.closest('[aria-disabled="true"]'));
  const selection = target.ownerDocument.getSelection();
  const ranges = captureSelectionRanges(target, selection);
  const ownRanges = ranges.filter((range) => editor
    ? editor.contains(range.startContainer) && editor.contains(range.endContainer)
    : range.intersectsNode(target));
  const canCopy = ownRanges.some((range) => range.toString().length > 0);
  // Declared text surfaces keep the same commands even without a selection.
  // Use the composed path so this also covers readonly code inside a shadow root.
  const textSurface = path.some((node) => node instanceof HTMLElement && node.hasAttribute('data-text-context-menu'));
  if (!editable && !canCopy && !textSurface) return null;
  // An empty editor may be right-clicked before Chromium has installed a caret.
  if (editor && ownRanges.length === 0) {
    const range = target.ownerDocument.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    ownRanges.push(range);
  }
  const selectedText = ownRanges.map((range) => range.toString()).join('');
  return {
    canCopy,
    editable,
    restore(command) {
      // An empty readonly target must not clear a selection or focus elsewhere.
      if (!editable && !canCopy) return false;
      if (!target.isConnected || ownRanges.some((range) => !range.startContainer.isConnected || !range.endContainer.isConnected)
        || ownRanges.map((range) => range.toString()).join('') !== selectedText) return false;
      if (command && command !== 'copy' && (!editor?.isContentEditable || editor.closest('[aria-disabled="true"]'))) return false;
      if (editor) editor.focus({ preventScroll: true });
      else {
        const active = target.ownerDocument.activeElement;
        if (active instanceof HTMLElement) active.blur();
        target.closest<HTMLElement>('[tabindex], [role="dialog"]')?.focus({ preventScroll: true });
      }
      selection?.removeAllRanges();
      for (const range of ownRanges) selection?.addRange(range);
      return true;
    },
  };
}

export function captureSelectionRanges(target: HTMLElement, selection = target.ownerDocument.getSelection()): Range[] {
  if (!selection) return [];
  const root = target.getRootNode();
  if (root instanceof ShadowRoot && typeof selection.getComposedRanges === 'function') {
    // Chromium rescopes getRangeAt() to the host, hiding the code editor's selection.
    // Copy the composed endpoints into live ranges for validation and native editing.
    return selection.getComposedRanges({ shadowRoots: [root] }).map((selected) => {
      const range = target.ownerDocument.createRange();
      range.setStart(selected.startContainer, selected.startOffset);
      range.setEnd(selected.endContainer, selected.endOffset);
      return range;
    });
  }
  return Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange());
}

function captureTextControl(control: HTMLInputElement | HTMLTextAreaElement): TextContextMenuTarget | null {
  if (control.matches(':disabled') || (control instanceof HTMLInputElement && !textInputTypes.has(control.type))) return null;
  const start = control.selectionStart;
  const end = control.selectionEnd;
  const direction = control.selectionDirection ?? undefined;
  const value = control.value;
  const password = control instanceof HTMLInputElement && control.type === 'password';
  const canCopy = !password && start !== null && end !== null && end > start;
  const editable = !control.readOnly && !control.closest('[aria-disabled="true"]');
  return {
    canCopy,
    editable,
    restore(command) {
      if (!editable && !canCopy) return false;
      if (!control.isConnected || control.matches(':disabled') || control.value !== value) return false;
      if (command && command !== 'copy' && (control.readOnly || control.closest('[aria-disabled="true"]'))) return false;
      control.focus({ preventScroll: true });
      if (start !== null && end !== null) control.setSelectionRange(start, end, direction);
      return true;
    },
  };
}
