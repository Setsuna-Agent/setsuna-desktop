export const CONTENT_FIND_REQUEST = 'setsuna:content-find';

export function requestContentFind(target: Element | null): boolean {
  const scope = target?.closest<HTMLElement>('[data-content-find-scope]');
  if (scope) {
    scope.dispatchEvent(new Event(CONTENT_FIND_REQUEST));
    return true;
  }
  // The panel tab strip lives in the app toolbar, outside its content root.
  const slot = target?.closest('[data-workspace-panel-slot]')?.getAttribute('data-workspace-panel-slot');
  if (!slot) return false;
  const panel = [...document.querySelectorAll<HTMLElement>('[data-content-find-scope]')]
    .find((element) => element.dataset.contentFindScope === slot && !element.closest('[hidden], [aria-hidden="true"]'));
  if (!panel) return false;
  panel.dispatchEvent(new Event(CONTENT_FIND_REQUEST));
  return true;
}
