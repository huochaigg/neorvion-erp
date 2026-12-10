import type { ThemeRuntimeMode } from './types';

export interface ThemeRuntimeEnv {
  poweredByWujie?: boolean;
}

export function detectThemeRuntimeMode(
  requested: ThemeRuntimeMode | 'auto',
  env: ThemeRuntimeEnv = {},
): ThemeRuntimeMode {
  if (requested === 'HOST' || requested === 'EMBEDDED' || requested === 'STANDALONE') {
    if (requested === 'HOST') {
      return 'HOST';
    }
    if (requested === 'EMBEDDED') {
      return 'EMBEDDED';
    }
    return 'STANDALONE';
  }
  if (env.poweredByWujie) {
    return 'EMBEDDED';
  }
  return 'STANDALONE';
}

export function detectWujieFromWindow(win: {
  __POWERED_BY_WUJIE__?: boolean;
} | null | undefined): boolean {
  return Boolean(win?.__POWERED_BY_WUJIE__);
}

export function detectThemeRuntimeModeFromWindow(
  requested: ThemeRuntimeMode | 'auto',
  win?: { __POWERED_BY_WUJIE__?: boolean } | null,
): ThemeRuntimeMode {
  const target =
    win ??
    (typeof window === 'undefined'
      ? undefined
      : { __POWERED_BY_WUJIE__: (window as Window & { __POWERED_BY_WUJIE__?: boolean }).__POWERED_BY_WUJIE__ });
  return detectThemeRuntimeMode(requested, { poweredByWujie: detectWujieFromWindow(target) });
}

export function canEditTheme(mode: ThemeRuntimeMode): boolean {
  return mode === 'HOST' || mode === 'STANDALONE';
}

export function shouldPersistTheme(mode: ThemeRuntimeMode): boolean {
  return canEditTheme(mode);
}

export function shouldBroadcastTheme(mode: ThemeRuntimeMode): boolean {
  return mode === 'HOST';
}

export function shouldFollowHostTheme(mode: ThemeRuntimeMode): boolean {
  return mode === 'EMBEDDED';
}
