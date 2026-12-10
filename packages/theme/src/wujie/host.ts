import type { ThemeChangeMeta, ThemeSnapshot } from '../types';
import { emitThemeChanged, type ThemeEventBus } from './events';

export interface HostThemeBroadcastOptions {
  bus: ThemeEventBus;
  getSnapshot: () => ThemeSnapshot;
  /** ColorPicker 拖动预览的跨应用同步节流，单位毫秒。 */
  previewThrottleMs?: number;
  now?: () => number;
}

/**
 * Shell 作为主题权威来源：应用立即广播，预览按节流广播。
 * 不会把子应用事件回写到宿主，避免循环。
 */
export function createHostThemeBroadcaster(options: HostThemeBroadcastOptions): {
  onChange: (snapshot: ThemeSnapshot, meta: ThemeChangeMeta) => void;
  flush: () => void;
  dispose: () => void;
} {
  const throttleMs = options.previewThrottleMs ?? 200;
  const now = options.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: ThemeSnapshot | null = null;
  let lastEmitAt = Number.NEGATIVE_INFINITY;
  let disposed = false;

  const emit = (snapshot: ThemeSnapshot) => {
    if (disposed) {
      return;
    }
    lastEmitAt = now();
    pending = null;
    emitThemeChanged(options.bus, snapshot);
  };

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending) {
      emit(pending);
    }
  };

  return {
    onChange(snapshot, meta) {
      if (!meta.broadcast || disposed) {
        return;
      }
      if (meta.reason === 'preview') {
        pending = snapshot;
        const elapsed = now() - lastEmitAt;
        if (elapsed >= throttleMs) {
          emit(snapshot);
          return;
        }
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            if (pending) {
              emit(pending);
            }
          }, throttleMs - elapsed);
        }
        return;
      }
      flush();
      emit(snapshot);
    },
    flush,
    dispose() {
      disposed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
    },
  };
}
