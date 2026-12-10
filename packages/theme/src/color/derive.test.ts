import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { contrastRatio } from './contrast';
import { buildSeedFromCustom, deriveTokens } from './derive';
import { THEME_PRESETS } from '../presets';

describe('deriveTokens', () => {
  it('六套预设的正文对比度均达到 WCAG AA', () => {
    for (const preset of THEME_PRESETS) {
      const { tokens, errors } = deriveTokens(preset.seed);
      assert.deepEqual(errors, []);
      assert.ok(
        contrastRatio(tokens.textPrimary, tokens.bgContainer) >= 4.5,
        `${preset.id} 容器文字对比不足`,
      );
      assert.ok(
        contrastRatio(tokens.textPrimary, tokens.bgLayout) >= 4.5,
        `${preset.id} 页面文字对比不足`,
      );
    }
  });

  it('自定义颜色会生成 hover / selected / 语义色，而不是只改背景', () => {
    const { tokens } = deriveTokens({
      background: '#111827',
      container: '#1E293B',
      text: '#D7E0ED',
      primary: '#60A5FA',
      colorScheme: 'dark',
    });
    assert.notEqual(tokens.bgHover, tokens.bgLayout);
    assert.notEqual(tokens.bgSelected, tokens.bgLayout);
    assert.notEqual(tokens.primaryHover, tokens.primary);
    assert.ok(tokens.success);
    assert.ok(tokens.error);
    assert.ok(tokens.overlay.startsWith('rgba'));
  });

  it('非法自定义颜色会报错并回退', () => {
    const result = buildSeedFromCustom({
      background: 'not-a-color',
      primary: '#1677FF',
      colorScheme: 'light',
    });
    assert.ok(result.errors.length > 0);
    assert.equal(result.seed.background, '#F5F7FA');
  });
});
