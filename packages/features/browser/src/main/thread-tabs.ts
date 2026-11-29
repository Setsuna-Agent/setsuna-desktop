type PendingTabSelection = { tabId: string; order: number };

class BrowserWindowSelection {
  // undefined means that this window has only received a request; null is an actual selection of no page.
  tabId: string | null | undefined;
  private order = 0;
  private confirmedOrder = 0;
  private readonly opens = new Map<string, number>();
  private popup?: PendingTabSelection;
  private renderer?: PendingTabSelection;

  expectOpen(tabId: string): void {
    this.opens.set(tabId, ++this.order);
  }

  expectPopup(tabId: string): void {
    // Missing popups have no waiter to clean them up. Keep only the latest, independently of the renderer's choice.
    this.popup = { tabId, order: ++this.order };
  }

  setActive(tabId: string | null, registered: boolean): void {
    const order = ++this.order;
    if (tabId !== null && !registered) this.renderer = { tabId, order };
    else this.confirm(tabId, order);
  }

  registered(tabId: string): void {
    const order = Math.max(this.opens.get(tabId) ?? 0,
      this.popup?.tabId === tabId ? this.popup.order : 0, this.renderer?.tabId === tabId ? this.renderer.order : 0);
    this.confirm(tabId, order);
  }

  finishOpen(tabId: string): void {
    this.opens.delete(tabId);
    if (this.renderer?.tabId === tabId) this.renderer = undefined;
  }

  private confirm(tabId: string | null, order: number): void {
    // Guest registration may finish out of order. Only a newer confirmed intent can replace a live choice.
    if (order <= this.confirmedOrder) return;
    this.confirmedOrder = order;
    this.tabId = tabId;
    if (this.popup && this.popup.order <= order) this.popup = undefined;
    if (this.renderer && this.renderer.order <= order) this.renderer = undefined;
  }
}

/** Window focus is transient. Retain each conversation's selection in the windows that hosted it. */
export class BrowserThreadTabs {
  private readonly visible = new Map<number, string | null>();
  private readonly selections = new Map<string, Map<number, BrowserWindowSelection>>();
  private readonly parents = new Map<string, { parent: string; senderId?: number }>();

  setSideParent(senderId: number, threadId: string, parent: string | null): void {
    const existing = this.parents.get(threadId);
    if (existing && existing.senderId !== senderId) return;
    if (parent) this.parents.set(threadId, { senderId, parent });
    else {
      this.parents.delete(threadId);
      this.selections.delete(threadId);
    }
  }

  setSubagentParent(threadId: string, parent: string): void {
    if (parent !== threadId && !this.parents.has(threadId)) this.parents.set(threadId, { parent });
  }

  layoutThread(senderId: number, threadId: string): string {
    const host = this.parents.get(threadId);
    return host && (host.senderId === undefined || host.senderId === senderId) ? host.parent : threadId;
  }

  visit(senderId: number, threadId: string | null): void {
    const previous = this.visible.get(senderId);
    if (previous === threadId) return;
    this.visible.set(senderId, threadId);
    // Remember the last window to leave as well, in case the OS next focuses a window that never showed this thread.
    for (const id of [previous, threadId]) {
      if (!id) continue;
      const windows = this.windowsFor(id);
      const selection = windows.get(senderId) ?? new BrowserWindowSelection();
      selection.tabId ??= null;
      windows.delete(senderId);
      windows.set(senderId, selection);
    }
  }

  isVisible(senderId: number, threadId: string | null): boolean {
    return threadId !== null && this.visible.get(senderId) === this.layoutThread(senderId, threadId);
  }

  windowFor(threadId: string, focusHistory: readonly number[], purpose: 'open' | 'control'): number | null {
    const host = this.parents.get(threadId);
    if (host?.senderId !== undefined) return host.senderId;
    // Child pages are displayed in the parent's window. Existing pages remain controllable in their own window.
    const parentWindows = host && this.selections.get(host.parent);
    const ownedWindows = this.selections.get(threadId);
    const windows = purpose === 'open' ? parentWindows ?? ownedWindows : ownedWindows ?? parentWindows;
    if (!windows) return null;
    const recent = [...windows].reverse().filter(([, selection]) => purpose === 'open' || selection.tabId !== undefined)
      .map(([sender]) => sender);
    const eligible = new Set(recent);
    const ordered = [...new Set([...focusHistory.filter(sender => eligible.has(sender)), ...recent])];
    return ordered.find(sender => this.isVisible(sender, threadId)) ?? ordered[0] ?? null;
  }

  selected(threadId: string, senderId: number | null): string | null {
    return senderId === null ? null : this.selections.get(threadId)?.get(senderId)?.tabId ?? null;
  }

  selectionFor(threadId: string, senderId: number): BrowserWindowSelection {
    const windows = this.windowsFor(threadId);
    const existing = windows.get(senderId);
    if (existing) return existing;
    const selection = new BrowserWindowSelection();
    windows.set(senderId, selection);
    return selection;
  }

  registered(threadId: string | null, senderId: number | undefined, tabId: string): void {
    if (threadId && senderId !== undefined) this.selections.get(threadId)?.get(senderId)?.registered(tabId);
  }

  forgetWindow(senderId: number): void {
    this.visible.delete(senderId);
    for (const [threadId, windows] of this.selections) {
      windows.delete(senderId);
      if (!windows.size) this.selections.delete(threadId);
    }
    for (const [threadId, host] of this.parents) {
      if (host.senderId === senderId || (host.senderId === undefined && !this.selections.has(threadId))) this.parents.delete(threadId);
    }
  }

  clear(): void {
    this.visible.clear();
    this.parents.clear();
    this.selections.clear();
  }

  private windowsFor(threadId: string): Map<number, BrowserWindowSelection> {
    const existing = this.selections.get(threadId);
    if (existing) return existing;
    const windows = new Map<number, BrowserWindowSelection>();
    this.selections.set(threadId, windows);
    return windows;
  }
}
