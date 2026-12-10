import { THEME_CHANGED_EVENT } from '../constants';
import type { ThemeSnapshot } from '../types';

export { THEME_CHANGED_EVENT };

export interface ThemeEventBus {
  $on: (event: string, callback: (...args: unknown[]) => void) => unknown;
  $off: (event: string, callback: (...args: unknown[]) => void) => unknown;
  $emit: (event: string, ...args: unknown[]) => unknown;
}

export function emitThemeChanged(bus: ThemeEventBus, snapshot: ThemeSnapshot): void {
  bus.$emit(THEME_CHANGED_EVENT, snapshot);
}

export function subscribeThemeChanged(
  bus: ThemeEventBus,
  handler: (payload: unknown) => void,
): () => void {
  const wrapped = (...args: unknown[]) => {
    handler(args[0]);
  };
  bus.$on(THEME_CHANGED_EVENT, wrapped);
  return () => {
    bus.$off(THEME_CHANGED_EVENT, wrapped);
  };
}

export function createMemoryEventBus(): ThemeEventBus & { listenerCount(event: string): number } {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  return {
    $on(event, callback) {
      const set = listeners.get(event) ?? new Set();
      set.add(callback);
      listeners.set(event, set);
    },
    $off(event, callback) {
      const set = listeners.get(event);
      if (!set) {
        return;
      }
      set.delete(callback);
    },
    $emit(event, ...args) {
      const set = listeners.get(event);
      if (!set) {
        return;
      }
      for (const listener of [...set]) {
        listener(...args);
      }
    },
    listenerCount(event) {
      return listeners.get(event)?.size ?? 0;
    },
  };
}
