import { parseThemePreference } from './preference';
import { getPresetSeed } from './presets';
import type { ColorScheme, ThemePresetId, ThemeSeed, ThemeSnapshot } from './types';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function parseSeed(value: unknown): ThemeSeed | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  if (
    typeof record.background !== 'string' ||
    typeof record.container !== 'string' ||
    typeof record.text !== 'string' ||
    typeof record.primary !== 'string'
  ) {
    return null;
  }
  const colorScheme: ColorScheme = record.colorScheme === 'dark' ? 'dark' : 'light';
  return {
    background: record.background,
    container: record.container,
    text: record.text,
    primary: record.primary,
    colorScheme,
  };
}

export function parseThemeSnapshot(value: unknown): ThemeSnapshot | null {
  const record = asRecord(value);
  if (!record) {
    return null;
  }
  if (typeof record.revision !== 'number' || !Number.isFinite(record.revision)) {
    return null;
  }
  if (typeof record.originId !== 'string' || !record.originId) {
    return null;
  }
  const parsedPref = parseThemePreference(record.preference);
  if (parsedPref.fallback && !asRecord(record.preference)) {
    return null;
  }
  const resolved = asRecord(record.resolved);
  const seed = parseSeed(resolved?.seed) ?? getPresetSeed('classic-light');
  const presetId = (resolved?.presetId as ThemePresetId | undefined) ?? parsedPref.preference.presetId;
  const colorScheme: ColorScheme =
    resolved?.colorScheme === 'dark' || resolved?.colorScheme === 'light'
      ? resolved.colorScheme
      : seed.colorScheme;
  const source = record.source === 'standalone' ? 'standalone' : 'host';
  return {
    preference: parsedPref.preference,
    resolved: {
      presetId,
      colorScheme,
      seed: { ...seed, colorScheme },
    },
    revision: record.revision,
    originId: record.originId,
    source,
  };
}

export function isStaleSnapshot(
  incoming: Pick<ThemeSnapshot, 'originId' | 'revision'>,
  current: Pick<ThemeSnapshot, 'originId' | 'revision'> | null,
): boolean {
  if (!current) {
    return false;
  }
  if (incoming.originId !== current.originId) {
    return false;
  }
  return incoming.revision <= current.revision;
}
