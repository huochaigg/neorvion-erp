import type { ThemeManager } from '../manager';
import { parseThemeSnapshot } from '../snapshot';
import { subscribeThemeChanged, type ThemeEventBus } from './events';

export interface EmbeddedThemeBridgeDeps {
  getHostSnapshot: () => unknown;
  bus?: ThemeEventBus | null;
}

/**
 * 先注册监听再读取快照，避免「初始化与监听之间」丢掉事件。
 * 过期 revision 被丢弃；originId 变化（Shell 重建）则接受。
 */
export function attachEmbeddedThemeBridge(
  manager: ThemeManager,
  deps: EmbeddedThemeBridgeDeps,
): () => void {
  let unsub: (() => void) | undefined;
  if (deps.bus) {
    unsub = subscribeThemeChanged(deps.bus, (payload) => {
      manager.applySnapshot(payload);
    });
  }
  const initial = deps.getHostSnapshot();
  if (parseThemeSnapshot(initial) || initial) {
    manager.applySnapshot(initial);
  }
  return () => {
    unsub?.();
  };
}

export function readWujieThemeSnapshot(win: {
  $wujie?: {
    props?: { getThemeSnapshot?: () => unknown };
    bus?: ThemeEventBus;
  };
}): unknown {
  const getter = win.$wujie?.props?.getThemeSnapshot;
  return typeof getter === 'function' ? getter() : undefined;
}

export function createBrowserEmbeddedDeps(win: Window & {
  $wujie?: {
    props?: { getThemeSnapshot?: () => unknown };
    bus?: ThemeEventBus;
  };
} = window): EmbeddedThemeBridgeDeps {
  return {
    getHostSnapshot: () => readWujieThemeSnapshot(win),
    bus: win.$wujie?.bus,
  };
}
