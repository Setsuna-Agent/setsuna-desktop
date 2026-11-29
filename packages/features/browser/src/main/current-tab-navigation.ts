import type { WebContents } from 'electron';
import { BROWSER_IPC_CHANNELS } from '../contracts/bridge.js';

type PendingNavigation = { senderId: number; navigate(guest: WebContents): void; timeout: ReturnType<typeof setTimeout> };

/** The trusted renderer creates a guest for an internal homepage. Referrers and POST data stay
 * in main until that exact window and current-tab panel register their replacement guest. */
export class CurrentTabNavigations {
  private readonly pending = new Map<string, PendingNavigation>();

  prepare(host: WebContents, tabId: string, navigate: (guest: WebContents) => void): void {
    if (host.isDestroyed()) return;
    const key = `${host.id}/${tabId}`;
    this.remove(key);
    const timeout = setTimeout(() => this.remove(key), 15_000);
    timeout.unref();
    this.pending.set(key, { senderId: host.id, navigate, timeout });
    host.send(BROWSER_IPC_CHANNELS.prepareCurrentTab, tabId);
  }

  registered(tabId: string, guest: WebContents): void {
    const key = `${guest.hostWebContents?.id}/${tabId}`;
    this.remove(key)?.navigate(guest);
  }

  clear(senderId?: number): void {
    for (const [key, entry] of this.pending) {
      if (senderId === undefined || entry.senderId === senderId) this.remove(key);
    }
  }

  private remove(key: string): PendingNavigation | undefined {
    const entry = this.pending.get(key);
    if (entry) { clearTimeout(entry.timeout); this.pending.delete(key); }
    return entry;
  }
}
