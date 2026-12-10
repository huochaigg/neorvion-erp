import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  canEditTheme,
  detectThemeRuntimeMode,
  shouldBroadcastTheme,
  shouldFollowHostTheme,
  shouldPersistTheme,
} from './runtime';

describe('HOST / EMBEDDED / STANDALONE', () => {
  it('显式模式优先生效', () => {
    assert.equal(detectThemeRuntimeMode('HOST', { poweredByWujie: true }), 'HOST');
    assert.equal(detectThemeRuntimeMode('STANDALONE', { poweredByWujie: true }), 'STANDALONE');
    assert.equal(detectThemeRuntimeMode('EMBEDDED', { poweredByWujie: false }), 'EMBEDDED');
  });

  it('auto 在 Wujie 中判定为嵌入', () => {
    assert.equal(detectThemeRuntimeMode('auto', { poweredByWujie: true }), 'EMBEDDED');
    assert.equal(detectThemeRuntimeMode('auto', { poweredByWujie: false }), 'STANDALONE');
  });

  it('权限边界：嵌入不可编辑、不可持久化、不广播', () => {
    assert.equal(canEditTheme('HOST'), true);
    assert.equal(canEditTheme('STANDALONE'), true);
    assert.equal(canEditTheme('EMBEDDED'), false);
    assert.equal(shouldPersistTheme('EMBEDDED'), false);
    assert.equal(shouldBroadcastTheme('HOST'), true);
    assert.equal(shouldBroadcastTheme('STANDALONE'), false);
    assert.equal(shouldFollowHostTheme('EMBEDDED'), true);
    assert.equal(shouldFollowHostTheme('HOST'), false);
  });
});
