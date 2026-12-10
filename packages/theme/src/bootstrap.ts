import { applyCssVariables } from './adapters/css-variables';
import { ThemeManager, ensureThemeManager, type ThemeManagerOptions } from './manager';
import { detectThemeRuntimeModeFromWindow } from './runtime';
import type { ThemeRuntimeMode } from './types';

export interface BootstrapThemeOptions {
  mode: ThemeRuntimeMode | 'auto';
  appName: string;
  borderRadius?: number;
}

/**
 * 在 React 渲染前应用已存储的主题，减少白屏闪烁。
 * 嵌入模式不读独立缓存，等待宿主快照。
 */
export function bootstrapTheme(options: BootstrapThemeOptions): ThemeManager {
  const mode = detectThemeRuntimeModeFromWindow(options.mode);
  const manager = ensureThemeManager({
    mode,
    appName: options.appName,
  } satisfies ThemeManagerOptions);
  if (mode !== 'EMBEDDED') {
    applyCssVariables(manager.getResolved().tokens, manager.getResolved().colorScheme);
  }
  return manager;
}

export function applyManagerTokens(manager: ThemeManager): void {
  const resolved = manager.getResolved();
  applyCssVariables(resolved.tokens, resolved.colorScheme);
}
