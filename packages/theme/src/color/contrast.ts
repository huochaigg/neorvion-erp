import { WCAG_AA_NORMAL } from '../constants';
import { parseHexColor, rgbToHex, type RgbColor } from './parse';

function srgbToLinear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: RgbColor): number {
  return (
    0.2126 * srgbToLinear(color.r) + 0.7152 * srgbToLinear(color.g) + 0.0722 * srgbToLinear(color.b)
  );
}

export function hexLuminance(hex: string): number {
  const parsed = parseHexColor(hex);
  return parsed ? relativeLuminance(parsed) : 0;
}

export function contrastRatio(foreground: string, background: string): number {
  const fg = parseHexColor(foreground);
  const bg = parseHexColor(background);
  if (!fg || !bg) {
    return 1;
  }
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function isDarkHex(hex: string): boolean {
  return hexLuminance(hex) < 0.45;
}

const BLACK = '#000000';
const WHITE = '#FFFFFF';

/**
 * 保证前景相对背景达到指定对比度。
 * 不足时在黑/白中选更好的一方；仍不足则返回更好的一方并带上 warning。
 */
export function ensureContrast(
  foreground: string,
  background: string,
  minRatio = WCAG_AA_NORMAL,
): { color: string; ratio: number; adjusted: boolean; warning?: string } {
  const current = contrastRatio(foreground, background);
  if (current >= minRatio) {
    return { color: foreground, ratio: current, adjusted: false };
  }
  const blackRatio = contrastRatio(BLACK, background);
  const whiteRatio = contrastRatio(WHITE, background);
  const fallback = whiteRatio >= blackRatio ? WHITE : BLACK;
  const fallbackRatio = Math.max(blackRatio, whiteRatio);
  if (fallbackRatio < minRatio) {
    return {
      color: fallback,
      ratio: fallbackRatio,
      adjusted: true,
      warning: `背景 ${background} 与文字对比度仅 ${fallbackRatio.toFixed(2)}，低于 WCAG AA ${minRatio}:1`,
    };
  }
  return {
    color: fallback,
    ratio: fallbackRatio,
    adjusted: true,
    warning: `文字 ${foreground} 相对背景对比不足，已修正为 ${fallback}`,
  };
}

export function pickReadableOn(background: string): string {
  return ensureContrast(WHITE, background).color === WHITE &&
    contrastRatio(WHITE, background) >= contrastRatio(BLACK, background)
    ? WHITE
    : contrastRatio(WHITE, background) >= contrastRatio(BLACK, background)
      ? WHITE
      : BLACK;
}

export function bestReadable(background: string): string {
  return contrastRatio(WHITE, background) >= contrastRatio(BLACK, background) ? WHITE : BLACK;
}

export function toSolidHex(color: string): string {
  const parsed = parseHexColor(color);
  return parsed ? rgbToHex(parsed) : color;
}
