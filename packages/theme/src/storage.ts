import { THEME_STORAGE_KEY_SHELL, themeStorageKeyStandalone } from './constants';
import {
  parseThemePreferenceJson,
  serializeThemePreference,
  DEFAULT_THEME_PREFERENCE,
} from './preference';
import type { ThemePreference, ThemeRuntimeMode, ThemeStorageAdapter } from './types';

export function themeStorageKey(mode: ThemeRuntimeMode, appName: string): string | null {
  if (mode === 'EMBEDDED') {
    return null;
  }
  if (mode === 'HOST') {
    return THEME_STORAGE_KEY_SHELL;
  }
  return themeStorageKeyStandalone(appName);
}

export function createBrowserStorage(): ThemeStorageAdapter {
  return {
    getItem(key) {
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    setItem(key, value) {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        // 隐私模式或配额满时忽略，应用继续使用内存偏好。
      }
    },
    removeItem(key) {
      try {
        globalThis.localStorage?.removeItem(key);
      } catch {
        // ignore
      }
    },
  };
}

export function createMemoryStorage(initial?: Record<string, string>): ThemeStorageAdapter {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

export interface ThemeStorage {
  key: string | null;
  read(): ThemePreference;
  write(preference: ThemePreference): void;
}

export function createThemeStorage(
  mode: ThemeRuntimeMode,
  appName: string,
  adapter: ThemeStorageAdapter = createBrowserStorage(),
): ThemeStorage {
  const key = themeStorageKey(mode, appName);
  return {
    key,
    read() {
      if (!key) {
        return { ...DEFAULT_THEME_PREFERENCE };
      }
      try {
        return parseThemePreferenceJson(adapter.getItem(key)).preference;
      } catch {
        return { ...DEFAULT_THEME_PREFERENCE };
      }
    },
    write(preference) {
      if (!key) {
        return;
      }
      try {
        adapter.setItem(key, serializeThemePreference(preference));
      } catch {
        // 隐私模式或配额满时忽略，应用继续使用内存偏好。
      }
    },
  };
}
