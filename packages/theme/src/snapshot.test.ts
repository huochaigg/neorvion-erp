import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { isStaleSnapshot, parseThemeSnapshot } from './snapshot';

describe('ThemeSnapshot', () => {
  const sample = {
    preference: { schemaVersion: 1, followSystem: false, presetId: 'soft-dark' },
    resolved: {
      presetId: 'soft-dark',
      colorScheme: 'dark',
      seed: {
        background: '#181A1F',
        container: '#22252B',
        text: '#D5D9E0',
        primary: '#779DEC',
        colorScheme: 'dark',
      },
    },
    revision: 4,
    originId: 'shell-1',
    source: 'host',
  };

  it('解析合法快照', () => {
    const parsed = parseThemeSnapshot(sample);
    assert.ok(parsed);
    assert.equal(parsed?.resolved.presetId, 'soft-dark');
    assert.equal(parsed?.revision, 4);
  });

  it('缺 revision / originId 视为非法', () => {
    assert.equal(parseThemeSnapshot({ ...sample, revision: 'x' }), null);
    assert.equal(parseThemeSnapshot({ ...sample, originId: '' }), null);
    assert.equal(parseThemeSnapshot(null), null);
  });

  it('同 origin 的旧 revision 过期，不同 origin 不过期', () => {
    assert.equal(isStaleSnapshot(sample, { originId: 'shell-1', revision: 4 }), true);
    assert.equal(isStaleSnapshot(sample, { originId: 'shell-1', revision: 5 }), true);
    assert.equal(isStaleSnapshot(sample, { originId: 'shell-1', revision: 3 }), false);
    assert.equal(isStaleSnapshot(sample, { originId: 'shell-2', revision: 99 }), false);
    assert.equal(isStaleSnapshot(sample, null), false);
  });
});
