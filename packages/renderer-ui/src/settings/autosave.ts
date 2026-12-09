type Save<T> = (isCurrent: () => boolean) => Promise<T>;
export type SettingsSaveTiming = 'debounced' | 'immediate' | 'blur';

/** One queue per settings document. Each submitted edit runs after the previous write settles. */
export class SettingsAutosave<T = void> {
  private pending?: Save<T>;
  private writing?: Promise<T>;
  private timer?: ReturnType<typeof setTimeout>;
  private version = 0;

  get revision() { return this.version; }
  get dirty() { return Boolean(this.pending || this.writing); }
  get inFlight() { return this.writing; }

  stage(save: Save<T>, when: 'immediate'): Promise<T>;
  stage(save: Save<T>, when?: SettingsSaveTiming): Promise<T> | undefined;
  stage(save: Save<T>, when: SettingsSaveTiming = 'debounced') {
    this.cancel();
    if (when === 'immediate') return this.submit(save);
    this.pending = save;
    if (when === 'debounced') this.timer = setTimeout(() => this.flush(), 360);
  }

  flushScheduled() {
    if (this.timer !== undefined) void this.flush();
  }

  flush(): Promise<T> | undefined {
    clearTimeout(this.timer);
    this.timer = undefined;
    const save = this.pending;
    this.pending = undefined;
    return save ? this.submit(save) : this.writing;
  }

  cancel() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.version += 1;
  }

  private submit(save: Save<T>): Promise<T> {
    const revision = this.version;
    const isCurrent = () => this.version === revision;
    const run = () => save(isCurrent);
    const write = (this.writing ?? Promise.resolve()).then(run, run);
    this.writing = write;
    void write.then(
      () => { if (this.writing === write) this.writing = undefined; },
      () => {
        if (this.writing === write) this.writing = undefined;
        // Retry the failed edit only while it is still the user's latest intent.
        if (isCurrent()) this.pending = save;
      },
    );
    return write;
  }
}
