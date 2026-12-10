/** 主题运行模式：宿主 / Wujie 嵌入 / 子应用独立运行。 */
export type ThemeRuntimeMode = 'HOST' | 'EMBEDDED' | 'STANDALONE';

/** 已解析的明暗基调，用于 algorithm 与 color-scheme。 */
export type ColorScheme = 'light' | 'dark';

/** 内置预设与自定义。classic-light 为默认，对应规范中的「经典浅色」。 */
export type ThemePresetId =
  | 'classic-light'
  | 'soft-light'
  | 'soft-dark'
  | 'graphite'
  | 'ocean'
  | 'warm-gray'
  | 'custom';

/** 主题种子：由预设或自定义颜色提供，完整 token 由算法衍生。 */
export interface ThemeSeed {
  background: string;
  container: string;
  text: string;
  primary: string;
  colorScheme: ColorScheme;
}

/** 自定义主题草稿。基础设置只改 background / primary；高级设置可覆盖容器与文字。 */
export interface CustomThemeDraft {
  background: string;
  primary: string;
  /** 未提供时由算法按基调从 background 推导。 */
  container?: string;
  /** 未提供时由算法按对比度从 background 推导。 */
  text?: string;
  colorScheme: ColorScheme;
}

/**
 * 持久化的个人外观偏好。
 * 只存 preference，不存计算后的 CSS Variables。
 */
export interface ThemePreference {
  schemaVersion: 1;
  /** 为 true 时按 prefers-color-scheme 在经典浅色 / 柔和深色之间切换。 */
  followSystem: boolean;
  presetId: ThemePresetId;
  custom?: CustomThemeDraft;
}

export interface ThemeTokens {
  bgLayout: string;
  bgContainer: string;
  bgElevated: string;
  bgSidebar: string;
  bgHeader: string;
  textPrimary: string;
  textSecondary: string;
  textDisabled: string;
  textHeader: string;
  border: string;
  primary: string;
  primaryHover: string;
  primaryActive: string;
  primaryText: string;
  bgHover: string;
  bgActive: string;
  bgSelected: string;
  focus: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  skeleton: string;
  overlay: string;
  codeBg: string;
  codeText: string;
}

export interface ThemePreset {
  id: Exclude<ThemePresetId, 'custom'>;
  name: string;
  description: string;
  seed: ThemeSeed;
}

export interface ResolvedTheme {
  preference: ThemePreference;
  presetId: ThemePresetId;
  colorScheme: ColorScheme;
  seed: ThemeSeed;
  tokens: ThemeTokens;
  /** 单调递增，用于丢弃过期的跨应用事件。 */
  revision: number;
  /** Shell 重建后 originId 会变，子应用应接受新来源即使 revision 更小。 */
  originId: string;
  source: 'host' | 'standalone' | 'system' | 'snapshot' | 'bootstrap' | 'preview' | 'apply' | 'storage';
}

/**
 * 跨 Wujie 传递的主题快照。
 * 子应用用 revision + originId 判断是否过期，不得自行覆盖宿主。
 */
export interface ThemeSnapshot {
  preference: ThemePreference;
  resolved: {
    presetId: ThemePresetId;
    colorScheme: ColorScheme;
    seed: ThemeSeed;
  };
  revision: number;
  originId: string;
  source: 'host' | 'standalone';
}

export interface ThemeChangeMeta {
  reason: 'apply' | 'preview' | 'reset' | 'snapshot' | 'system' | 'storage' | 'bootstrap';
  persist: boolean;
  broadcast: boolean;
}

export type ThemeListener = (resolved: ResolvedTheme, meta: ThemeChangeMeta) => void;

export interface ThemeApplyResult {
  ok: boolean;
  resolved: ResolvedTheme;
  warnings: string[];
  errors: string[];
}

export interface ThemeStorageAdapter {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
