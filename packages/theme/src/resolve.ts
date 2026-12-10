import { deriveTokens } from './color/derive';
import { DEFAULT_PRESET_ID } from './constants';
import { DEFAULT_THEME_PREFERENCE } from './preference';
import { getPresetSeed } from './presets';
import type {
  ColorScheme,
  ResolvedTheme,
  ThemePreference,
  ThemePresetId,
  ThemeSeed,
} from './types';

export interface ResolveThemeInput {
  preference: ThemePreference;
  systemScheme: ColorScheme;
  revision: number;
  originId: string;
  source: ResolvedTheme['source'];
}

export function readSystemColorScheme(
  matchMediaImpl?: (query: string) => { matches: boolean },
): ColorScheme {
  try {
    const matcher = matchMediaImpl ?? (typeof matchMedia === 'function' ? matchMedia : undefined);
    if (!matcher) {
      return 'light';
    }
    return matcher('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function seedFromPreference(preference: ThemePreference, systemScheme: ColorScheme): {
  seed: ThemeSeed;
  presetId: ThemePresetId;
  source: ResolvedTheme['source'];
} {
  if (preference.followSystem) {
    const presetId = systemScheme === 'dark' ? 'soft-dark' : 'classic-light';
    return { seed: getPresetSeed(presetId), presetId, source: 'system' };
  }
  if (preference.presetId === 'custom' && preference.custom) {
    const derived = deriveTokens({
      background: preference.custom.background,
      primary: preference.custom.primary,
      container:
        preference.custom.container ??
        (preference.custom.colorScheme === 'dark' ? '#22252B' : '#FFFFFF'),
      text: preference.custom.text ?? (preference.custom.colorScheme === 'dark' ? '#D5D9E0' : '#303846'),
      colorScheme: preference.custom.colorScheme,
    });
    return { seed: derived.seed, presetId: 'custom', source: 'standalone' };
  }
  const presetId =
    preference.presetId === 'custom' ? DEFAULT_PRESET_ID : preference.presetId;
  return { seed: getPresetSeed(presetId), presetId, source: 'standalone' };
}

export function resolveTheme(input: ResolveThemeInput): ResolvedTheme {
  const { seed, presetId, source } = seedFromPreference(input.preference, input.systemScheme);
  const derived = deriveTokens(seed);
  return {
    preference: input.preference,
    presetId,
    colorScheme: derived.seed.colorScheme,
    seed: derived.seed,
    tokens: derived.tokens,
    revision: input.revision,
    originId: input.originId,
    source: input.source === 'snapshot' ? 'snapshot' : source === 'system' ? 'system' : input.source,
  };
}

export function resolveDefaultTheme(originId: string, revision = 1): ResolvedTheme {
  return resolveTheme({
    preference: { ...DEFAULT_THEME_PREFERENCE },
    systemScheme: 'light',
    revision,
    originId,
    source: 'standalone',
  });
}
