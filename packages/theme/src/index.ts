export type {
  ColorScheme,
  CustomThemeDraft,
  ResolvedTheme,
  ThemeApplyResult,
  ThemeChangeMeta,
  ThemeListener,
  ThemePreference,
  ThemePreset,
  ThemePresetId,
  ThemeRuntimeMode,
  ThemeSeed,
  ThemeSnapshot,
  ThemeStorageAdapter,
  ThemeTokens,
} from './types';

export {
  CSS_VAR_NAMES,
  DEFAULT_PRESET_ID,
  RECOMMENDED_BACKGROUNDS,
  RECOMMENDED_PRIMARIES,
  THEME_CHANGED_EVENT,
  THEME_SCHEMA_VERSION,
  THEME_STORAGE_KEY_SHELL,
  WCAG_AA_LARGE,
  WCAG_AA_NORMAL,
  themeStorageKeyStandalone,
} from './constants';

export { contrastRatio, ensureContrast, hexLuminance, isDarkHex } from './color/contrast';
export { deriveTokens, buildSeedFromCustom } from './color/derive';
export { isValidHexColor, mixHex, normalizeHex, parseHexColor } from './color/parse';

export { THEME_PRESETS, getPresetSeed, getThemePreset, isBuiltInPresetId, listPresetTokens } from './presets';
export {
  DEFAULT_THEME_PREFERENCE,
  parseThemePreference,
  parseThemePreferenceJson,
  serializeThemePreference,
} from './preference';
export {
  createBrowserStorage,
  createMemoryStorage,
  createThemeStorage,
  themeStorageKey,
} from './storage';
export {
  canEditTheme,
  detectThemeRuntimeMode,
  detectThemeRuntimeModeFromWindow,
  shouldBroadcastTheme,
  shouldFollowHostTheme,
  shouldPersistTheme,
} from './runtime';
export { readSystemColorScheme, resolveDefaultTheme, resolveTheme } from './resolve';
export { isStaleSnapshot, parseThemeSnapshot } from './snapshot';
export {
  ThemeManager,
  ensureThemeManager,
  getThemeManager,
  managerScopeId,
  resetThemeManagersForTests,
} from './manager';
export type { ThemeManagerOptions } from './manager';

export { applyCssVariables, collectThemeStyleTargets, tokensToCssVars } from './adapters/css-variables';
export { createAntdThemeConfig } from './adapters/antd';

export { THEME_CHANGED_EVENT as SHELL_THEME_CHANGED_EVENT } from './wujie/events';
export {
  createMemoryEventBus,
  emitThemeChanged,
  subscribeThemeChanged,
} from './wujie/events';
export type { ThemeEventBus } from './wujie/events';
export { createHostThemeBroadcaster } from './wujie/host';
export {
  attachEmbeddedThemeBridge,
  createBrowserEmbeddedDeps,
  readWujieThemeSnapshot,
} from './wujie/embedded';

export { applyManagerTokens, bootstrapTheme } from './bootstrap';
export { ThemeProvider } from './react/ThemeProvider';
export { ThemedConfigProvider } from './react/ThemedConfigProvider';
export { NeorvionThemeRoot } from './react/NeorvionThemeRoot';
export { useTheme, useThemeManager, useOptionalThemeManager } from './react/useTheme';
export { ThemeSettings } from './react/ThemeSettings';
export { ThemeSettingsTrigger } from './react/ThemeSettingsTrigger';
export { ThemeColorPicker } from './react/ThemeColorPicker';
export { ThemePreview } from './react/ThemePreview';
export { ThemePresetCard } from './react/ThemePresetCard';
