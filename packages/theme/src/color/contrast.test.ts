import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { contrastRatio, ensureContrast } from './contrast';

describe('contrastRatio', () => {
  it('黑白对比度为 21', () => {
    assert.equal(Number(contrastRatio('#000000', '#FFFFFF').toFixed(2)), 21);
  });

  it('相同颜色对比度为 1', () => {
    assert.equal(contrastRatio('#303846', '#303846'), 1);
  });
});

describe('ensureContrast', () => {
  it('已满足 AA 时不改色', () => {
    const result = ensureContrast('#303846', '#FFFFFF');
    assert.equal(result.adjusted, false);
    assert.equal(result.color, '#303846');
    assert.ok(result.ratio >= 4.5);
  });

  it('浅色背景上的浅色文字会修正为深色', () => {
    const result = ensureContrast('#F5F7FA', '#FFFFFF');
    assert.equal(result.adjusted, true);
    assert.equal(result.color, '#000000');
    assert.ok(result.ratio >= 4.5);
  });

  it('深色背景上的深色文字会修正为白色', () => {
    const result = ensureContrast('#111827', '#111827');
    assert.equal(result.adjusted, true);
    assert.equal(result.color, '#FFFFFF');
    assert.ok(result.ratio >= 4.5);
  });
});
