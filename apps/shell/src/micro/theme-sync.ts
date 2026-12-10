import { SHELL_EVENTS } from '@neorvion/shared';
import { getThemeManager, managerScopeId, type ThemeSnapshot } from '@neorvion/theme';
import { bus } from 'wujie';

export function getShellThemeSnapshot(): ThemeSnapshot | undefined {
  return getThemeManager(managerScopeId('HOST', 'shell'))?.getSnapshot();
}

export function emitShellThemeSnapshot(): void {
  const snapshot = getShellThemeSnapshot();
  if (!snapshot) {
    return;
  }
  bus.$emit(SHELL_EVENTS.themeChanged, snapshot);
}
