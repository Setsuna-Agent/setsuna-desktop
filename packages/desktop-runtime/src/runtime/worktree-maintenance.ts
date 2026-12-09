type Cleanup = (signal: AbortSignal) => Promise<void>;

/** Coalesces post-create cleanup. Construction does not scan repositories. */
export class WorktreeMaintenance {
  private readonly requests = new Map<string, Cleanup>();
  private active: { projectId: string; controller: AbortController } | null = null;
  private closed = false;
  private running: Promise<void> | null = null;

  schedule(projectId: string, cleanup: Cleanup): void {
    if (this.closed) return;
    this.requests.set(projectId, cleanup);
    this.start();
  }

  cancelProject(projectId: string): void {
    this.requests.delete(projectId);
    if (this.active?.projectId === projectId) this.active.controller.abort();
  }

  pendingCount(): number {
    return this.requests.size + Number(Boolean(this.running));
  }

  async close(): Promise<void> {
    this.closed = true;
    this.active?.controller.abort();
    this.requests.clear();
    await this.running;
  }

  private start(): void {
    if (this.running || !this.requests.size) return;
    this.running = Promise.resolve().then(async () => {
      for (const [projectId, cleanup] of this.requests) {
        this.requests.delete(projectId);
        const controller = new AbortController();
        this.active = { projectId, controller };
        await cleanup(controller.signal).catch(() => undefined);
        this.active = null;
      }
    }).finally(() => {
      this.running = null;
      this.start();
    });
  }
}
