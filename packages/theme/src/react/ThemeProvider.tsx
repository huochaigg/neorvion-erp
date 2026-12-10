import { createContext, useEffect, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { applyCssVariables } from '../adapters/css-variables';
import {
  ThemeManager,
  ensureThemeManager,
  managerScopeId,
} from '../manager';
import { detectThemeRuntimeModeFromWindow } from '../runtime';
import type { ThemeRuntimeMode } from '../types';
import { attachEmbeddedThemeBridge, createBrowserEmbeddedDeps } from '../wujie/embedded';
import { createHostThemeBroadcaster, type HostThemeBroadcastOptions } from '../wujie/host';
import type { ThemeEventBus } from '../wujie/events';

export interface ThemeProviderProps {
  appName: string;
  mode?: ThemeRuntimeMode | 'auto';
  children: ReactNode;
  /** 仅 HOST 需要，用于向子应用广播。 */
  hostBus?: ThemeEventBus | null;
  previewThrottleMs?: number;
}

export const ThemeManagerContext = createContext<ThemeManager | null>(null);

export function ThemeProvider({
  appName,
  mode = 'auto',
  children,
  hostBus = null,
  previewThrottleMs = 200,
}: ThemeProviderProps) {
  const resolvedMode = detectThemeRuntimeModeFromWindow(mode);
  const manager = useMemo(
    () => ensureThemeManager({ mode: resolvedMode, appName }),
    [appName, resolvedMode],
  );

  useLayoutEffect(() => {
    const apply = () => {
      const current = manager.getResolved();
      applyCssVariables(current.tokens, current.colorScheme);
    };
    apply();
    return manager.subscribe(apply);
  }, [manager]);

  useEffect(() => {
    if (resolvedMode !== 'HOST' || !hostBus) {
      return undefined;
    }
    const broadcaster = createHostThemeBroadcaster({
      bus: hostBus,
      getSnapshot: () => manager.getSnapshot(),
      previewThrottleMs,
    } satisfies HostThemeBroadcastOptions);
    const unsub = manager.subscribe((_resolved, meta) => {
      broadcaster.onChange(manager.getSnapshot(), meta);
    });
    return () => {
      unsub();
      broadcaster.dispose();
    };
  }, [hostBus, manager, previewThrottleMs, resolvedMode]);

  useEffect(() => {
    if (resolvedMode !== 'EMBEDDED') {
      return undefined;
    }
    return attachEmbeddedThemeBridge(manager, createBrowserEmbeddedDeps());
  }, [manager, resolvedMode]);

  useEffect(() => {
    if (resolvedMode === 'EMBEDDED') {
      return undefined;
    }
    const onStorage = (event: StorageEvent) => {
      if (!event.key) {
        return;
      }
      manager.handleStorageEvent(event.key, event.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [manager, resolvedMode]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      manager.handleSystemChange();
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [manager]);

  return <ThemeManagerContext.Provider value={manager}>{children}</ThemeManagerContext.Provider>;
}

export function themeScopeId(mode: ThemeRuntimeMode, appName: string): string {
  return managerScopeId(mode, appName);
}
