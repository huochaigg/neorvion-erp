import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  DEFAULT_THEME_PREFERENCE,
  parseThemePreference,
  parseThemePreferenceJson,
} from './preference';

describe('parseThemePreference', () => {
  it('非法数据回退默认经典浅色', () => {
    assert.deepEqual(parseThemePreference(null).preference, DEFAULT_THEME_PREFERENCE);
    assert.equal(parseThemePreference('x').fallback, true);
    assert.equal(parseThemePreferenceJson('{').fallback, true);
    assert.equal(parseThemePreferenceJson(null).fallback, true);
  });

  it('未知 schema 会迁移到 v1', () => {
    const result = parseThemePreference({
      schemaVersion: 0,
      followSystem: true,
      presetId: 'ocean',
    });
    assert.equal(result.migrated, true);
    assert.equal(result.preference.schemaVersion, 1);
    assert.equal(result.preference.followSystem, true);
    assert.equal(result.preference.presetId, 'ocean');
  });

  it('自定义主题缺颜色时回退默认', () => {
    const result = parseThemePreference({
      schemaVersion: 1,
      followSystem: false,
      presetId: 'custom',
      custom: { background: 'red' },
    });
    assert.equal(result.fallback, true);
    assert.equal(result.preference.presetId, 'classic-light');
  });

  it('合法自定义主题可以解析', () => {
    const result = parseThemePreference({
      schemaVersion: 1,
      followSystem: false,
      presetId: 'custom',
      custom: {
        background: '#111827',
        primary: '#60A5FA',
        colorScheme: 'dark',
      },
    });
    assert.equal(result.fallback, false);
    assert.equal(result.preference.presetId, 'custom');
    assert.equal(result.preference.custom?.background, '#111827');
  });
});
