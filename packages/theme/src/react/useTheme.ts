import { useContext, useMemo, useSyncExternalStore } from 'react';
import type { ThemeManager } from '../manager';
import { canEditTheme } from '../runtime';
import type { ResolvedTheme, ThemeApplyResult, ThemePreference } from '../types';
import { ThemeManagerContext } from './ThemeProvider';

export interface UseThemeResult {
  manager: ThemeManager;
  resolved: ResolvedTheme;
  mode: ThemeManager['mode'];
  canEdit: boolean;
  preview: (preference: ThemePreference) => ThemeApplyResult;
  apply: (preference: ThemePreference) => ThemeApplyResult;
  cancelPreview: () => void;
  resetToDefault: () => ThemeApplyResult;
}

export function useOptionalThemeManager(): ThemeManager | null {
  return useContext(ThemeManagerContext);
}

export function useThemeManager(): ThemeManager {
  const manager = useOptionalThemeManager();
  if (!manager) {
    throw new Error('useTheme 必须在 ThemeProvider 内使用');
  }
  return manager;
}

export function useTheme(): UseThemeResult {
  const manager = useThemeManager();
  const resolved = useSyncExternalStore(
    (onStoreChange) => manager.subscribe(onStoreChange),
    () => manager.getResolved(),
    () => manager.getResolved(),
  );
  return useMemo(
    () => ({
      manager,
      resolved,
      mode: manager.mode,
      canEdit: canEditTheme(manager.mode),
      preview: (preference) => manager.preview(preference),
      apply: (preference) => manager.apply(preference),
      cancelPreview: () => {
        manager.cancelPreview();
      },
      resetToDefault: () => manager.resetToDefault(),
    }),
    [manager, resolved],
  );
}
