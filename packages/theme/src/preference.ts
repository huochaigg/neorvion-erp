import { isValidHexColor, normalizeHex } from './color/parse';
import { THEME_SCHEMA_VERSION } from './constants';
import { isBuiltInPresetId } from './presets';
import type { ColorScheme, CustomThemeDraft, ThemePreference, ThemePresetId } from './types';

export const DEFAULT_THEME_PREFERENCE: ThemePreference = {
  schemaVersion: 1,
  followSystem: false,
  presetId: 'classic-light',
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function parseColorScheme(value: unknown): ColorScheme | null {
  return value === 'light' || value === 'dark' ? value : null;
}

function parseCustom(value: unknown): CustomThemeDraft | undefined {
  const record = asRecord(value);
  if (!record) {
    return undefined;
  }
  if (typeof record.background !== 'string' || typeof record.primary !== 'string') {
    return undefined;
  }
  if (!isValidHexColor(record.background) || !isValidHexColor(record.primary)) {
    return undefined;
  }
  const colorScheme = parseColorScheme(record.colorScheme) ?? (undefined as ColorScheme | undefined);
  const draft: CustomThemeDraft = {
    background: normalizeHex(record.background)!,
    primary: normalizeHex(record.primary)!,
    colorScheme: colorScheme ?? 'light',
  };
  if (typeof record.container === 'string' && isValidHexColor(record.container)) {
    draft.container = normalizeHex(record.container)!;
  }
  if (typeof record.text === 'string' && isValidHexColor(record.text)) {
    draft.text = normalizeHex(record.text)!;
  }
  return draft;
}

function parsePresetId(value: unknown): ThemePresetId {
  if (value === 'custom' || isBuiltInPresetId(String(value))) {
    return value as ThemePresetId;
  }
  return 'classic-light';
}

/**
 * 解析偏好。非法 / 旧版本数据回退默认，不抛错。
 * schemaVersion 预留迁移；当前仅接受 1。
 */
export function parseThemePreference(value: unknown): {
  preference: ThemePreference;
  migrated: boolean;
  fallback: boolean;
} {
  const record = asRecord(value);
  if (!record) {
    return { preference: { ...DEFAULT_THEME_PREFERENCE }, migrated: false, fallback: true };
  }

  const version = record.schemaVersion;
  let migrated = false;
  if (version !== THEME_SCHEMA_VERSION) {
    migrated = true;
  }

  const followSystem = record.followSystem === true;
  const presetId = parsePresetId(record.presetId);
  const custom = parseCustom(record.custom);

  if (presetId === 'custom' && !custom) {
    return {
      preference: { ...DEFAULT_THEME_PREFERENCE },
      migrated,
      fallback: true,
    };
  }

  return {
    preference: {
      schemaVersion: 1,
      followSystem,
      presetId: followSystem ? presetId : presetId,
      custom,
    },
    migrated,
    fallback: false,
  };
}

export function parseThemePreferenceJson(raw: string | null): {
  preference: ThemePreference;
  migrated: boolean;
  fallback: boolean;
} {
  if (!raw) {
    return { preference: { ...DEFAULT_THEME_PREFERENCE }, migrated: false, fallback: true };
  }
  try {
    return parseThemePreference(JSON.parse(raw) as unknown);
  } catch {
    return { preference: { ...DEFAULT_THEME_PREFERENCE }, migrated: false, fallback: true };
  }
}

export function serializeThemePreference(preference: ThemePreference): string {
  return JSON.stringify({
    schemaVersion: 1,
    followSystem: preference.followSystem,
    presetId: preference.presetId,
    custom: preference.custom,
  });
}
