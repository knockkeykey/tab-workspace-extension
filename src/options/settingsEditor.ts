import { clone, HISTORY_LIMIT } from '../shared/history';
import type { Settings } from '../shared/types';

/** Settings-only history; writes stay ordered when several controls change quickly. */
export class SettingsEditor {
  current: Settings;
  private confirmed: Settings;
  private past: Settings[] = [];
  private future: Settings[] = [];
  private group: string | undefined;
  private revision = 0;
  private pending: Promise<void> = Promise.resolve();

  constructor(
    initial: Settings,
    private write: (settings: Settings) => Promise<void>,
    private publish: (settings: Settings) => void,
    private notify: (message: string) => void,
  ) {
    this.current = clone(initial);
    this.confirmed = clone(initial);
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  breakGroup(): void { this.group = undefined; }
  flush(): Promise<void> { return this.pending; }

  update(next: Settings, group?: string): void {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return;
    if (!group || group !== this.group || !this.canUndo) {
      this.past.push(this.current);
      this.past.splice(0, Math.max(0, this.past.length - HISTORY_LIMIT));
    }
    if (group && group === this.group && JSON.stringify(next) === JSON.stringify(this.past.at(-1))) {
      this.past.pop();
    }
    this.group = group;
    this.future = [];
    this.commit(next, '已生效');
  }

  undo(): void {
    const previous = this.past.pop();
    if (!previous) return;
    this.future.push(this.current);
    this.breakGroup();
    this.commit(previous, '已撤销设置');
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
    this.breakGroup();
    this.commit(next, '已重做设置');
  }

  // A backup import changes more than settings, so it starts a new local history.
  replace(settings: Settings): void {
    this.revision++;
    this.current = clone(settings);
    this.confirmed = clone(settings);
    this.past = [];
    this.future = [];
    this.breakGroup();
    this.publish(this.current);
  }

  private commit(settings: Settings, message: string): void {
    const snapshot = clone(settings);
    const revision = ++this.revision;
    this.current = snapshot;
    this.publish(snapshot);
    this.pending = this.pending.then(async () => {
      await this.write(snapshot);
      this.confirmed = snapshot;
      if (revision === this.revision) this.notify(message);
    }).catch(() => {
      // A newer full snapshot may still succeed; only roll back the latest failure.
      if (revision !== this.revision) return;
      this.replace(this.confirmed);
      this.notify('设置未能生效，已恢复上次成功的状态');
    });
  }
}
