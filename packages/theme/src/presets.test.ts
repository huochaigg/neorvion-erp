import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { isValidHexColor } from './color/parse';
import { THEME_PRESETS, getThemePreset, isBuiltInPresetId } from './presets';

describe('THEME_PRESETS', () => {
  it('包含规范要求的六套主题', () => {
    assert.deepEqual(
      THEME_PRESETS.map((item) => item.id),
      ['classic-light', 'soft-light', 'soft-dark', 'graphite', 'ocean', 'warm-gray'],
    );
  });

  it('种子色与产品规范一致', () => {
    const expectSeed = {
      'classic-light': ['#F5F7FA', '#FFFFFF', '#303846', '#1677FF', 'light'],
      'soft-light': ['#EAEDEB', '#F5F5F0', '#3D4642', '#568575', 'light'],
      'soft-dark': ['#181A1F', '#22252B', '#D5D9E0', '#779DEC', 'dark'],
      graphite: ['#141414', '#202020', '#D9D9D9', '#8B9FC8', 'dark'],
      ocean: ['#111827', '#1E293B', '#D7E0ED', '#60A5FA', 'dark'],
      'warm-gray': ['#E8E3D9', '#F3EFE6', '#514B42', '#9B7955', 'light'],
    } as const;
    for (const preset of THEME_PRESETS) {
      const [background, container, text, primary, scheme] = expectSeed[preset.id];
      assert.equal(preset.seed.background, background);
      assert.equal(preset.seed.container, container);
      assert.equal(preset.seed.text, text);
      assert.equal(preset.seed.primary, primary);
      assert.equal(preset.seed.colorScheme, scheme);
      assert.ok(isValidHexColor(background));
    }
  });

  it('未知 id 不是内置预设', () => {
    assert.equal(isBuiltInPresetId('custom'), false);
    assert.equal(getThemePreset('missing'), undefined);
  });
});
