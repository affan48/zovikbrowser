import type { DownloadGate } from './downloads';

import { session } from 'electron';
import { randomUUID } from 'node:crypto';
import { Permissions } from './permissions';
import { allowWebsiteRequest, restrictSession } from './security';
import type { Tab, TabSnapshot } from './tab';

export class Workspace {
  readonly browserSession: Electron.Session;

  readonly tabs: Tab[] = [];
  readonly closed: TabSnapshot[] = [];
  activeId = 0;
  private readonly pendingClosures = new Set<Promise<void>>();

  constructor(readonly temporary: boolean, downloadGate?: DownloadGate, readonly permissions = new Permissions()) {
    this.browserSession = temporary
      ? session.fromPartition('zovik-private-' + randomUUID(), { cache: false })
      : session.fromPartition('persist:zovik-normal');
    restrictSession(this.browserSession, allowWebsiteRequest, this.permissions, temporary ? undefined : downloadGate);
  }

  get active() { return this.tabs.find((tab) => tab.state.id === this.activeId); }

  recordClosed(snapshot: TabSnapshot) {
    this.closed.push(snapshot);
    if (this.closed.length > 20) this.closed.shift();
  }

  trackClosure(disposed: Promise<void>) {
    this.pendingClosures.add(disposed);
    void disposed.finally(() => this.pendingClosures.delete(disposed));
    return disposed;
  }

  async clearPrivate() {
    if (!this.temporary) return;
    this.closed.length = 0;
    this.permissions.clear();
    await Promise.all(this.pendingClosures);
    await Promise.all([
      this.browserSession.clearStorageData(),
      this.browserSession.clearCache(),
      this.browserSession.clearAuthCache(),
      this.browserSession.closeAllConnections(),
    ]);
  }
}
