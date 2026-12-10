import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'vitest';
import { ThemeManager, resetThemeManagersForTests } from './manager';
import { createMemoryStorage } from './storage';
import type { ThemePreference } from './types';
import { attachEmbeddedThemeBridge } from './wujie/embedded';
import { createHostThemeBroadcaster } from './wujie/host';
import { createMemoryEventBus } from './wujie/events';

afterEach(() => {
  resetThemeManagersForTests();
});

function hostManager(system: 'light' | 'dark' = 'light') {
  return new ThemeManager({
    mode: 'HOST',
    appName: 'shell',
    originId: 'shell-origin',
    storageAdapter: createMemoryStorage(),
    readSystemScheme: () => system,
  });
}

describe('ThemeManager', () => {
  it('嵌入模式拒绝本地 apply，也不写独立缓存', () => {
    const adapter = createMemoryStorage();
    const manager = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'knowledge',
      storageAdapter: adapter,
    });
    const result = manager.apply({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    assert.equal(result.ok, false);
    assert.equal(adapter.getItem('neorvion:theme:v1:knowledge:standalone'), null);
  });

  it('自定义主题取消预览后回到已应用值', () => {
    const manager = hostManager();
    manager.apply({ schemaVersion: 1, followSystem: false, presetId: 'graphite' });
    const custom: ThemePreference = {
      schemaVersion: 1,
      followSystem: false,
      presetId: 'custom',
      custom: { background: '#111827', primary: '#60A5FA', colorScheme: 'dark' },
    };
    const preview = manager.preview(custom);
    assert.equal(preview.ok, true);
    assert.equal(manager.getResolved().presetId, 'custom');
    manager.cancelPreview();
    assert.equal(manager.getResolved().presetId, 'graphite');
    assert.equal(manager.getAppliedPreference().presetId, 'graphite');
  });

  it('应用自定义主题会持久化 preference', () => {
    const adapter = createMemoryStorage();
    const manager = new ThemeManager({
      mode: 'STANDALONE',
      appName: 'knowledge',
      storageAdapter: adapter,
    });
    const result = manager.apply({
      schemaVersion: 1,
      followSystem: false,
      presetId: 'custom',
      custom: { background: '#E8E3D9', primary: '#9B7955', colorScheme: 'light' },
    });
    assert.equal(result.ok, true);
    const saved = adapter.getItem('neorvion:theme:v1:knowledge:standalone');
    assert.ok(saved);
    assert.match(saved, /"presetId":"custom"/);
    assert.match(saved, /#E8E3D9/);
  });

  it('getAppliedPreference 必须作为方法调用，不能当 useState 初始化器传入', () => {
    const manager = hostManager();
    const unbound = manager.getAppliedPreference;
    assert.throws(() => unbound());
    assert.equal(manager.getAppliedPreference().presetId, 'classic-light');
  });

  it('非法自定义颜色拒绝应用', () => {
    const manager = hostManager();
    const result = manager.apply({
      schemaVersion: 1,
      followSystem: false,
      presetId: 'custom',
      custom: { background: 'zzz', primary: '#1677FF', colorScheme: 'light' },
    });
    assert.equal(result.ok, false);
    assert.equal(manager.getResolved().presetId, 'classic-light');
  });

  it('跟随系统主题变化', () => {
    let system: 'light' | 'dark' = 'light';
    const manager = new ThemeManager({
      mode: 'HOST',
      appName: 'shell',
      storageAdapter: createMemoryStorage(),
      readSystemScheme: () => system,
    });
    manager.apply({ schemaVersion: 1, followSystem: true, presetId: 'classic-light' });
    assert.equal(manager.getResolved().presetId, 'classic-light');
    system = 'dark';
    manager.handleSystemChange();
    assert.equal(manager.getResolved().presetId, 'soft-dark');
    assert.equal(manager.getResolved().colorScheme, 'dark');
  });

  it('监听器可以清理，卸载后不再触发', () => {
    const manager = hostManager();
    let count = 0;
    const stop = manager.subscribe(() => {
      count += 1;
    });
    manager.apply({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    assert.equal(count, 1);
    stop();
    manager.apply({ schemaVersion: 1, followSystem: false, presetId: 'graphite' });
    assert.equal(count, 1);
    assert.equal(manager.listenerCount(), 0);
  });
});

describe('Wujie 主题同步', () => {
  it('子应用用初始快照对齐宿主，不依赖轮询', () => {
    const host = hostManager();
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'soft-dark' });
    const child = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'erp',
      storageAdapter: createMemoryStorage(),
    });
    attachEmbeddedThemeBridge(child, {
      getHostSnapshot: () => host.getSnapshot(),
    });
    assert.equal(child.getResolved().presetId, 'soft-dark');
    assert.equal(child.getResolved().colorScheme, 'dark');
  });

  it('EventBus 实时同步，过期 revision 被拦截', () => {
    const host = hostManager();
    const child = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'knowledge',
      storageAdapter: createMemoryStorage(),
    });
    const bus = createMemoryEventBus();
    const stop = attachEmbeddedThemeBridge(child, {
      getHostSnapshot: () => host.getSnapshot(),
      bus,
    });
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    bus.$emit('shell:theme-changed', host.getSnapshot());
    assert.equal(child.getResolved().presetId, 'ocean');

    const stale = { ...host.getSnapshot(), revision: 1 };
    child.applySnapshot(stale);
    assert.equal(child.getResolved().presetId, 'ocean');
    stop();
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'graphite' });
    bus.$emit('shell:theme-changed', host.getSnapshot());
    assert.equal(child.getResolved().presetId, 'ocean');
  });

  it('监听先于快照注册时不会丢掉更新', () => {
    const host = hostManager();
    const child = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'copilot',
      storageAdapter: createMemoryStorage(),
    });
    const bus = createMemoryEventBus();
    let snapshot = host.getSnapshot();
    const stop = attachEmbeddedThemeBridge(child, {
      getHostSnapshot: () => snapshot,
      bus,
    });
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'warm-gray' });
    bus.$emit('shell:theme-changed', host.getSnapshot());
    snapshot = host.getSnapshot();
    child.applySnapshot(snapshot);
    assert.equal(child.getResolved().presetId, 'warm-gray');
    stop();
  });

  it('KeepAlive 重新激活会接受当前快照', () => {
    const host = hostManager();
    const child = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'iam',
      storageAdapter: createMemoryStorage(),
    });
    attachEmbeddedThemeBridge(child, { getHostSnapshot: () => host.getSnapshot() });
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'graphite' });
    const accepted = child.applySnapshot(host.getSnapshot());
    assert.equal(accepted, true);
    assert.equal(child.getResolved().presetId, 'graphite');
    assert.equal(child.applySnapshot(host.getSnapshot()), false);
  });

  it('宿主预览节流，应用后立即同步最终值', () => {
    const host = hostManager();
    const bus = createMemoryEventBus();
    let now = 0;
    const broadcaster = createHostThemeBroadcaster({
      bus,
      getSnapshot: () => host.getSnapshot(),
      previewThrottleMs: 200,
      now: () => now,
    });
    const received: string[] = [];
    bus.$on('shell:theme-changed', (payload) => {
      const snap = payload as { resolved: { presetId: string } };
      received.push(snap.resolved.presetId);
    });
    host.preview({ schemaVersion: 1, followSystem: false, presetId: 'soft-light' });
    broadcaster.onChange(host.getSnapshot(), {
      reason: 'preview',
      persist: false,
      broadcast: true,
    });
    now = 50;
    host.preview({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    broadcaster.onChange(host.getSnapshot(), {
      reason: 'preview',
      persist: false,
      broadcast: true,
    });
    assert.deepEqual(received, ['soft-light']);
    host.apply({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    broadcaster.onChange(host.getSnapshot(), {
      reason: 'apply',
      persist: true,
      broadcast: true,
    });
    assert.equal(received.at(-1), 'ocean');
    broadcaster.dispose();
  });

  it('Shell 重建后 originId 变化，即使 revision 更小也接受', () => {
    const child = new ThemeManager({
      mode: 'EMBEDDED',
      appName: 'erp',
      storageAdapter: createMemoryStorage(),
    });
    child.applySnapshot({
      preference: { schemaVersion: 1, followSystem: false, presetId: 'ocean' },
      resolved: {
        presetId: 'ocean',
        colorScheme: 'dark',
        seed: {
          background: '#111827',
          container: '#1E293B',
          text: '#D7E0ED',
          primary: '#60A5FA',
          colorScheme: 'dark',
        },
      },
      revision: 9,
      originId: 'shell-a',
      source: 'host',
    });
    const accepted = child.applySnapshot({
      preference: { schemaVersion: 1, followSystem: false, presetId: 'classic-light' },
      resolved: {
        presetId: 'classic-light',
        colorScheme: 'light',
        seed: {
          background: '#F5F7FA',
          container: '#FFFFFF',
          text: '#303846',
          primary: '#1677FF',
          colorScheme: 'light',
        },
      },
      revision: 1,
      originId: 'shell-b',
      source: 'host',
    });
    assert.equal(accepted, true);
    assert.equal(child.getResolved().presetId, 'classic-light');
  });
});
