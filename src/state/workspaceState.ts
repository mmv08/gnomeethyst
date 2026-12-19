export type ScopeKey = `${number}:${number}`;

/**
 * Session state for window ordering per (workspace, monitor) scope and floating windows.
 * Scopes stay keyed by workspace/monitor so per-scope layouts can be added easily later.
 */
export class WorkspaceStateStore {
  private readonly orders = new Map<ScopeKey, string[]>();
  private readonly floating = new Set<string>();

  getOrder(workspaceIndex: number, monitorIndex: number): string[] {
    const key: ScopeKey = `${workspaceIndex}:${monitorIndex}`;
    const existing = this.orders.get(key);
    if (existing) return existing;

    const initial: string[] = [];
    this.orders.set(key, initial);
    return initial;
  }

  setOrder(workspaceIndex: number, monitorIndex: number, ids: string[]): void {
    this.orders.set(`${workspaceIndex}:${monitorIndex}`, ids);
  }

  isFloating(windowId: string): boolean {
    return this.floating.has(windowId);
  }

  toggleFloating(windowId: string): boolean {
    if (this.floating.has(windowId)) {
      this.floating.delete(windowId);
      return false;
    }
    this.floating.add(windowId);
    return true;
  }

  removeWindow(windowId: string): void {
    this.floating.delete(windowId);
  }

  reset(): void {
    this.orders.clear();
    this.floating.clear();
  }
}
