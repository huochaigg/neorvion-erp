import { deriveTokens } from './color/derive';
import { isValidHexColor } from './color/parse';
import { DEFAULT_THEME_PREFERENCE } from './preference';
import { isBuiltInPresetId } from './presets';
import { resolveTheme, readSystemColorScheme } from './resolve';
import {
  canEditTheme,
  shouldBroadcastTheme,
  shouldFollowHostTheme,
  shouldPersistTheme,
} from './runtime';
import { isStaleSnapshot, parseThemeSnapshot } from './snapshot';
import { createThemeStorage, type ThemeStorage } from './storage';
import type {
  ColorScheme,
  ResolvedTheme,
  ThemeApplyResult,
  ThemeChangeMeta,
  ThemeListener,
  ThemePreference,
  ThemeRuntimeMode,
  ThemeSnapshot,
  ThemeStorageAdapter,
} from './types';

export interface ThemeManagerOptions {
  mode: ThemeRuntimeMode;
  appName: string;
  originId?: string;
  storage?: ThemeStorage;
  storageAdapter?: ThemeStorageAdapter;
  readSystemScheme?: () => ColorScheme;
  now?: () => number;
}

function createOriginId(appName: string, now: () => number): string {
  return `${appName}-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function clonePreference(preference: ThemePreference): ThemePreference {
  return {
    schemaVersion: 1,
    followSystem: preference.followSystem,
    presetId: preference.presetId,
    custom: preference.custom ? { ...preference.custom } : undefined,
  };
}

export class ThemeManager {
  readonly mode: ThemeRuntimeMode;
  readonly appName: string;
  readonly originId: string;

  private readonly storage: ThemeStorage;
  private readonly readSystemScheme: () => ColorScheme;
  private readonly listeners = new Set<ThemeListener>();
  private appliedPreference: ThemePreference;
  private previewPreferenceValue: ThemePreference | null = null;
  private resolved: ResolvedTheme;
  private appliedSnapshot: Pick<ThemeSnapshot, 'originId' | 'revision'> | null = null;
  private revision: number;
  private disposed = false;

  constructor(options: ThemeManagerOptions) {
    this.mode = options.mode;
    this.appName = options.appName;
    this.originId = options.originId ?? createOriginId(options.appName, options.now ?? Date.now);
    this.storage =
      options.storage ??
      createThemeStorage(options.mode, options.appName, options.storageAdapter);
    this.readSystemScheme = options.readSystemScheme ?? (() => readSystemColorScheme());
    this.appliedPreference = shouldFollowHostTheme(this.mode)
      ? { ...DEFAULT_THEME_PREFERENCE }
      : this.storage.read();
    this.revision = 0;
    this.resolved = this.compute(this.appliedPreference, 'bootstrap');
  }

  getPreference(): ThemePreference {
    return clonePreference(this.previewPreferenceValue ?? this.appliedPreference);
  }

  getAppliedPreference(): ThemePreference {
    return clonePreference(this.appliedPreference);
  }

  getResolved(): ResolvedTheme {
    return this.resolved;
  }

  getSnapshot(): ThemeSnapshot {
    return {
      preference: clonePreference(this.previewPreferenceValue ?? this.appliedPreference),
      resolved: {
        presetId: this.resolved.presetId,
        colorScheme: this.resolved.colorScheme,
        seed: this.resolved.seed,
      },
      revision: this.resolved.revision,
      originId: this.originId,
      source: this.mode === 'HOST' ? 'host' : 'standalone',
    };
  }

  subscribe(listener: ThemeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  listenerCount(): number {
    return this.listeners.size;
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.previewPreferenceValue = null;
  }

  preview(preference: ThemePreference): ThemeApplyResult {
    if (!canEditTheme(this.mode)) {
      return {
        ok: false,
        resolved: this.resolved,
        warnings: [],
        errors: ['嵌入模式不允许修改本地主题'],
      };
    }
    const checked = this.validatePreference(preference);
    if (!checked.ok) {
      return checked;
    }
    this.previewPreferenceValue = clonePreference(checked.resolved.preference);
    this.resolved = this.compute(this.previewPreferenceValue, 'preview');
    this.emit({
      reason: 'preview',
      persist: false,
      broadcast: shouldBroadcastTheme(this.mode),
    });
    return {
      ok: true,
      resolved: this.resolved,
      warnings: checked.warnings,
      errors: [],
    };
  }

  cancelPreview(): ResolvedTheme {
    if (!this.previewPreferenceValue) {
      return this.resolved;
    }
    this.previewPreferenceValue = null;
    this.resolved = this.compute(this.appliedPreference, 'apply');
    this.emit({ reason: 'apply', persist: false, broadcast: shouldBroadcastTheme(this.mode) });
    return this.resolved;
  }

  apply(preference: ThemePreference): ThemeApplyResult {
    if (!canEditTheme(this.mode)) {
      return {
        ok: false,
        resolved: this.resolved,
        warnings: [],
        errors: ['嵌入模式不允许修改本地主题'],
      };
    }
    const checked = this.validatePreference(preference);
    if (!checked.ok) {
      return checked;
    }
    this.previewPreferenceValue = null;
    this.appliedPreference = clonePreference(checked.resolved.preference);
    this.resolved = this.compute(this.appliedPreference, 'apply');
    if (shouldPersistTheme(this.mode)) {
      this.storage.write(this.appliedPreference);
    }
    this.emit({
      reason: 'apply',
      persist: shouldPersistTheme(this.mode),
      broadcast: shouldBroadcastTheme(this.mode),
    });
    return {
      ok: true,
      resolved: this.resolved,
      warnings: checked.warnings,
      errors: [],
    };
  }

  resetToDefault(): ThemeApplyResult {
    return this.apply({ ...DEFAULT_THEME_PREFERENCE });
  }

  handleSystemChange(): ResolvedTheme {
    if (!(this.previewPreferenceValue ?? this.appliedPreference).followSystem) {
      return this.resolved;
    }
    this.resolved = this.compute(this.previewPreferenceValue ?? this.appliedPreference, 'system');
    this.emit({
      reason: 'system',
      persist: false,
      broadcast: shouldBroadcastTheme(this.mode),
    });
    return this.resolved;
  }

  handleStorageEvent(key: string, raw: string | null): ResolvedTheme | null {
    if (!this.storage.key || key !== this.storage.key) {
      return null;
    }
    if (raw == null) {
      return this.apply({ ...DEFAULT_THEME_PREFERENCE }).resolved;
    }
    const next = this.storage.read();
    this.previewPreferenceValue = null;
    this.appliedPreference = clonePreference(next);
    this.resolved = this.compute(this.appliedPreference, 'storage');
    this.emit({
      reason: 'storage',
      persist: false,
      broadcast: shouldBroadcastTheme(this.mode),
    });
    return this.resolved;
  }

  /**
   * 嵌入模式应用宿主快照。
   * 过期 revision 不会覆盖当前主题，但仍会重放 CSS（KeepAlive 重新激活）。
   * 返回是否接受了新快照。
   */
  applySnapshot(value: unknown): boolean {
    const snapshot = parseThemeSnapshot(value);
    if (!snapshot) {
      return false;
    }
    if (isStaleSnapshot(snapshot, this.appliedSnapshot)) {
      return false;
    }
    this.appliedSnapshot = { originId: snapshot.originId, revision: snapshot.revision };
    this.appliedPreference = clonePreference(snapshot.preference);
    this.previewPreferenceValue = null;
    this.revision = snapshot.revision;
    this.resolved = resolveTheme({
      preference: this.appliedPreference,
      systemScheme: this.readSystemScheme(),
      revision: snapshot.revision,
      originId: snapshot.originId,
      source: 'snapshot',
    });
    this.emit({
      reason: 'snapshot',
      persist: false,
      broadcast: false,
    });
    return true;
  }

  validatePreference(preference: ThemePreference): ThemeApplyResult {
    const warnings: string[] = [];
    const errors: string[] = [];
    const next: ThemePreference = {
      schemaVersion: 1,
      followSystem: Boolean(preference.followSystem),
      presetId: preference.presetId,
      custom: preference.custom,
    };
    if (next.presetId === 'custom') {
      const custom = next.custom;
      if (!custom) {
        errors.push('自定义主题缺少颜色配置');
      } else {
        if (!isValidHexColor(custom.background)) {
          errors.push('背景色不是合法 HEX');
        }
        if (!isValidHexColor(custom.primary)) {
          errors.push('品牌色不是合法 HEX');
        }
        if (custom.container && !isValidHexColor(custom.container)) {
          errors.push('容器背景色不是合法 HEX');
        }
        if (custom.text && !isValidHexColor(custom.text)) {
          errors.push('文字颜色不是合法 HEX');
        }
        if (errors.length === 0) {
          const derived = deriveTokens({
            background: custom.background,
            primary: custom.primary,
            container:
              custom.container ?? (custom.colorScheme === 'dark' ? '#22252B' : '#FFFFFF'),
            text: custom.text ?? (custom.colorScheme === 'dark' ? '#D5D9E0' : '#303846'),
            colorScheme: custom.colorScheme,
          });
          warnings.push(...derived.warnings);
          errors.push(...derived.errors);
          next.custom = {
            ...custom,
            background: derived.seed.background,
            primary: derived.seed.primary,
            container: derived.seed.container,
            text: derived.seed.text,
            colorScheme: derived.seed.colorScheme,
          };
        }
      }
    } else if (!isBuiltInPresetId(next.presetId)) {
      errors.push(`未知预设：${next.presetId}`);
    }

    if (errors.length > 0) {
      return { ok: false, resolved: this.resolved, warnings, errors };
    }

    const resolved = resolveTheme({
      preference: next,
      systemScheme: this.readSystemScheme(),
      revision: this.revision,
      originId: this.originId,
      source: 'standalone',
    });
    return { ok: true, resolved, warnings, errors };
  }

  private compute(preference: ThemePreference, source: ResolvedTheme['source']): ResolvedTheme {
    this.revision += 1;
    return resolveTheme({
      preference,
      systemScheme: this.readSystemScheme(),
      revision: this.revision,
      originId: this.originId,
      source,
    });
  }

  private emit(meta: ThemeChangeMeta): void {
    if (this.disposed) {
      return;
    }
    for (const listener of [...this.listeners]) {
      listener(this.resolved, meta);
    }
  }
}

const managers = new Map<string, ThemeManager>();

export function managerScopeId(mode: ThemeRuntimeMode, appName: string): string {
  return `${mode}:${appName}`;
}

export function getThemeManager(scopeId: string): ThemeManager | undefined {
  return managers.get(scopeId);
}

export function ensureThemeManager(options: ThemeManagerOptions): ThemeManager {
  const scopeId = managerScopeId(options.mode, options.appName);
  const existing = managers.get(scopeId);
  if (existing) {
    return existing;
  }
  const manager = new ThemeManager(options);
  managers.set(scopeId, manager);
  return manager;
}

export function resetThemeManagersForTests(): void {
  for (const manager of managers.values()) {
    manager.dispose();
  }
  managers.clear();
}
