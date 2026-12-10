export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const HEX6 = /^#?([0-9a-f]{6})$/i;
const HEX3 = /^#?([0-9a-f]{3})$/i;
const HEX8 = /^#?([0-9a-f]{8})$/i;

export function parseHexColor(value: string): RgbColor | null {
  const trimmed = value.trim();
  const hex8 = HEX8.exec(trimmed);
  if (hex8) {
    const raw = hex8[1];
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
    };
  }
  const hex6 = HEX6.exec(trimmed);
  if (hex6) {
    const raw = hex6[1];
    return {
      r: Number.parseInt(raw.slice(0, 2), 16),
      g: Number.parseInt(raw.slice(2, 4), 16),
      b: Number.parseInt(raw.slice(4, 6), 16),
    };
  }
  const hex3 = HEX3.exec(trimmed);
  if (hex3) {
    const raw = hex3[1];
    return {
      r: Number.parseInt(raw[0] + raw[0], 16),
      g: Number.parseInt(raw[1] + raw[1], 16),
      b: Number.parseInt(raw[2] + raw[2], 16),
    };
  }
  return null;
}

export function isValidHexColor(value: string): boolean {
  return parseHexColor(value) !== null;
}

function toHexPart(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

export function rgbToHex(color: RgbColor): string {
  return `#${toHexPart(color.r)}${toHexPart(color.g)}${toHexPart(color.b)}`;
}

export function normalizeHex(value: string): string | null {
  const parsed = parseHexColor(value);
  return parsed ? rgbToHex(parsed) : null;
}

export function mixRgb(from: RgbColor, to: RgbColor, amount: number): RgbColor {
  const t = Math.max(0, Math.min(1, amount));
  return {
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  };
}

export function mixHex(from: string, to: string, amount: number): string {
  const a = parseHexColor(from);
  const b = parseHexColor(to);
  if (!a || !b) {
    return from;
  }
  return rgbToHex(mixRgb(a, b, amount));
}

/** amount > 0 变亮，< 0 变暗。 */
export function adjustHex(hex: string, amount: number): string {
  const whiteOrBlack = amount >= 0 ? '#FFFFFF' : '#000000';
  return mixHex(hex, whiteOrBlack, Math.abs(amount));
}

export function withAlpha(hex: string, alpha: number): string {
  const parsed = parseHexColor(hex);
  if (!parsed) {
    return hex;
  }
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${Math.round(parsed.r)}, ${Math.round(parsed.g)}, ${Math.round(parsed.b)}, ${Number(a.toFixed(3))})`;
}
