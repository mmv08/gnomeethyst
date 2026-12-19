export type SignalEmitter = {
  connect(signal: string, callback: (...args: unknown[]) => void): number;
  disconnect(id: number): void;
};

/**
 * Tracks GObject signal subscriptions across global Shell objects and individual windows
 * so teardown during extension disable/reload is deterministic.
 */
export class SignalStore {
  private readonly signals = new Map<SignalEmitter, number[]>();

  connect(object: SignalEmitter, signal: string, callback: (...args: unknown[]) => void): void {
    const ids = this.signals.get(object) ?? [];
    ids.push(object.connect(signal, callback));
    this.signals.set(object, ids);
  }

  has(object: SignalEmitter): boolean {
    return this.signals.has(object);
  }

  disconnect(object: SignalEmitter): void {
    const ids = this.signals.get(object);
    if (!ids) return;
    this.signals.delete(object);
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const id = ids[i];
      if (id !== undefined) object.disconnect(id);
    }
  }

  disconnectAll(): void {
    const entries = [...this.signals.entries()].reverse();
    this.signals.clear();
    for (const [object, ids] of entries) {
      for (let i = ids.length - 1; i >= 0; i -= 1) {
        const id = ids[i];
        if (id !== undefined) object.disconnect(id);
      }
    }
  }
}
