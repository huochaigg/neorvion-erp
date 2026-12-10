import type { ThemePresetId } from './types';

export const THEME_SCHEMA_VERSION = 1 as const;

export const DEFAULT_PRESET_ID: Exclude<ThemePresetId, 'custom'> = 'classic-light';

/** 宿主全局偏好。不随租户切换。 */
export const THEME_STORAGE_KEY_SHELL = 'neorvion:theme:v1:shell';

export function themeStorageKeyStandalone(appName: string): string {
  return `neorvion:theme:v1:${appName}:standalone`;
}

/** 与 shell:tenant-changed 风格一致。 */
export const THEME_CHANGED_EVENT = 'shell:theme-changed';

export const WCAG_AA_NORMAL = 4.5;
export const WCAG_AA_LARGE = 3;

export const RECOMMENDED_BACKGROUNDS = {
  light: ['#F5F7FA', '#EAEDEB', '#E8E3D9', '#F8FAFC', '#FFFFFF', '#F3F5F8'],
  dark: ['#181A1F', '#141414', '#111827', '#0F172A', '#1E1E1E', '#22252B'],
} as const;

export const RECOMMENDED_PRIMARIES = [
  '#1677FF',
  '#0F4C81',
  '#568575',
  '#779DEC',
  '#8B9FC8',
  '#60A5FA',
  '#9B7955',
  '#6366F1',
  '#0D9488',
] as const;

export const CSS_VAR_NAMES = {
  bgLayout: '--nv-bg-layout',
  bgContainer: '--nv-bg-container',
  bgElevated: '--nv-bg-elevated',
  bgSidebar: '--nv-bg-sidebar',
  bgHeader: '--nv-bg-header',
  textPrimary: '--nv-text-primary',
  textSecondary: '--nv-text-secondary',
  textDisabled: '--nv-text-disabled',
  textHeader: '--nv-text-header',
  border: '--nv-border',
  primary: '--nv-primary',
  primaryHover: '--nv-primary-hover',
  primaryActive: '--nv-primary-active',
  primaryText: '--nv-primary-text',
  bgHover: '--nv-bg-hover',
  bgActive: '--nv-bg-active',
  bgSelected: '--nv-bg-selected',
  focus: '--nv-focus',
  success: '--nv-success',
  warning: '--nv-warning',
  error: '--nv-error',
  info: '--nv-info',
  skeleton: '--nv-skeleton',
  overlay: '--nv-overlay',
  codeBg: '--nv-code-bg',
  codeText: '--nv-code-text',
} as const;

/** 兼容各应用已有的短名变量。 */
export const CSS_VAR_ALIASES = {
  '--nv-bg': CSS_VAR_NAMES.bgLayout,
  '--nv-header': CSS_VAR_NAMES.bgHeader,
  '--nv-primary-legacy': CSS_VAR_NAMES.primary,
} as const;
