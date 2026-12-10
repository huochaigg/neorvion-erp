import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { DEFAULT_THEME_PREFERENCE } from './preference';
import { createMemoryStorage, createThemeStorage, themeStorageKey } from './storage';

describe('ThemeStorage', () => {
  it('HOST / STANDALONE / EMBEDDED 使用不同 key，嵌入模式不写缓存', () => {
    assert.equal(themeStorageKey('HOST', 'shell'), 'neorvion:theme:v1:shell');
    assert.equal(themeStorageKey('STANDALONE', 'knowledge'), 'neorvion:theme:v1:knowledge:standalone');
    assert.equal(themeStorageKey('EMBEDDED', 'knowledge'), null);
  });

  it('读写 preference 而不是 CSS 变量', () => {
    const adapter = createMemoryStorage();
    const storage = createThemeStorage('STANDALONE', 'knowledge', adapter);
    storage.write({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    assert.equal(storage.read().presetId, 'ocean');
    const raw = adapter.getItem('neorvion:theme:v1:knowledge:standalone');
    assert.ok(raw);
    assert.equal(raw.includes('--nv-bg-layout'), false);
  });

  it('存储失败时读回默认，不抛错', () => {
    const adapter = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
      removeItem() {
        throw new Error('blocked');
      },
    };
    const storage = createThemeStorage('HOST', 'shell', adapter);
    assert.deepEqual(storage.read(), DEFAULT_THEME_PREFERENCE);
    storage.write({ schemaVersion: 1, followSystem: true, presetId: 'graphite' });
  });

  it('嵌入与独立配置互不覆盖', () => {
    const adapter = createMemoryStorage();
    const standalone = createThemeStorage('STANDALONE', 'knowledge', adapter);
    const host = createThemeStorage('HOST', 'shell', adapter);
    standalone.write({ schemaVersion: 1, followSystem: false, presetId: 'ocean' });
    host.write({ schemaVersion: 1, followSystem: false, presetId: 'soft-dark' });
    assert.equal(standalone.read().presetId, 'ocean');
    assert.equal(host.read().presetId, 'soft-dark');
  });
});
