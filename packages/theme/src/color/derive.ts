import { WCAG_AA_LARGE, WCAG_AA_NORMAL } from '../constants';
import type { ColorScheme, CustomThemeDraft, ThemeSeed, ThemeTokens } from '../types';
import { bestReadable, contrastRatio, ensureContrast, hexLuminance, isDarkHex } from './contrast';
import { adjustHex, mixHex, normalizeHex, withAlpha } from './parse';

const SUCCESS = { light: '#389E0D', dark: '#73D13D' };
const WARNING = { light: '#D48806', dark: '#E8B339' };
const ERROR = { light: '#CF1322', dark: '#FF7875' };

export interface DeriveResult {
  seed: ThemeSeed;
  tokens: ThemeTokens;
  warnings: string[];
  errors: string[];
}

function mustHex(value: string, fallback: string): { hex: string; error?: string } {
  const hex = normalizeHex(value);
  if (!hex) {
    return { hex: fallback, error: `非法颜色：${value}` };
  }
  return { hex };
}

function inferScheme(background: string, explicit?: ColorScheme): ColorScheme {
  if (explicit) {
    return explicit;
  }
  return isDarkHex(background) ? 'dark' : 'light';
}

function defaultContainer(background: string, scheme: ColorScheme): string {
  return scheme === 'dark' ? adjustHex(background, 0.08) : '#FFFFFF';
}

function defaultText(scheme: ColorScheme): string {
  return scheme === 'dark' ? '#D5D9E0' : '#303846';
}

export function buildSeedFromCustom(draft: CustomThemeDraft): DeriveResult {
  const errors: string[] = [];
  const bg = mustHex(draft.background, '#F5F7FA');
  const primary = mustHex(draft.primary, '#1677FF');
  if (bg.error) {
    errors.push(bg.error);
  }
  if (primary.error) {
    errors.push(primary.error);
  }
  const scheme = inferScheme(bg.hex, draft.colorScheme);
  const containerRaw = draft.container
    ? mustHex(draft.container, defaultContainer(bg.hex, scheme))
    : { hex: defaultContainer(bg.hex, scheme) };
  const textRaw = draft.text
    ? mustHex(draft.text, defaultText(scheme))
    : { hex: defaultText(scheme) };
  if (containerRaw.error) {
    errors.push(containerRaw.error);
  }
  if (textRaw.error) {
    errors.push(textRaw.error);
  }

  const seed: ThemeSeed = {
    background: bg.hex,
    container: containerRaw.hex,
    text: textRaw.hex,
    primary: primary.hex,
    colorScheme: scheme,
  };
  const derived = deriveTokens(seed);
  return {
    seed: derived.seed,
    tokens: derived.tokens,
    warnings: derived.warnings,
    errors: [...errors, ...derived.errors],
  };
}

export function deriveTokens(seed: ThemeSeed): DeriveResult {
  const warnings: string[] = [];
  const errors: string[] = [];
  const background = normalizeHex(seed.background);
  const container = normalizeHex(seed.container);
  const text = normalizeHex(seed.text);
  const primary = normalizeHex(seed.primary);
  if (!background || !container || !text || !primary) {
    errors.push('主题种子包含非法颜色，已回退经典浅色');
    return deriveTokens({
      background: '#F5F7FA',
      container: '#FFFFFF',
      text: '#303846',
      primary: '#1677FF',
      colorScheme: 'light',
    });
  }

  const scheme = seed.colorScheme;
  const layoutContrast = ensureContrast(text, background, WCAG_AA_NORMAL);
  const containerContrast = ensureContrast(layoutContrast.color, container, WCAG_AA_NORMAL);
  if (layoutContrast.warning) {
    warnings.push(layoutContrast.warning);
  }
  if (containerContrast.warning && containerContrast.color !== layoutContrast.color) {
    warnings.push(containerContrast.warning);
  }
  const textPrimary = containerContrast.color;

  const textSecondary = ensureContrast(
    mixHex(textPrimary, container, scheme === 'dark' ? 0.35 : 0.38),
    container,
    WCAG_AA_LARGE,
  );
  if (textSecondary.warning) {
    warnings.push(`次要文字：${textSecondary.warning}`);
  }
  const textDisabled = mixHex(textPrimary, container, scheme === 'dark' ? 0.55 : 0.62);

  const bgElevated =
    scheme === 'dark' ? adjustHex(container, 0.06) : mixHex(container, '#FFFFFF', 0.4);
  const bgSidebar = scheme === 'dark' ? mixHex(container, background, 0.25) : container;
  const bgHeader =
    scheme === 'dark' ? mixHex(background, '#000000', 0.35) : mixHex(primary, '#000000', 0.45);
  const textHeader = bestReadable(bgHeader);

  const border =
    scheme === 'dark' ? mixHex(textPrimary, container, 0.78) : mixHex(textPrimary, container, 0.86);

  const primaryHover = scheme === 'dark' ? adjustHex(primary, 0.12) : adjustHex(primary, 0.1);
  const primaryActive = scheme === 'dark' ? adjustHex(primary, -0.08) : adjustHex(primary, -0.12);
  const primaryText = bestReadable(primary);
  if (contrastRatio(primaryText, primary) < WCAG_AA_LARGE) {
    warnings.push(`品牌色 ${primary} 上的按钮文字对比偏低`);
  }

  const bgHover = mixHex(primary, container, scheme === 'dark' ? 0.88 : 0.92);
  const bgActive = mixHex(primary, container, scheme === 'dark' ? 0.8 : 0.86);
  const bgSelected = mixHex(primary, container, scheme === 'dark' ? 0.82 : 0.88);

  const success = SUCCESS[scheme];
  const warning = WARNING[scheme];
  const error = ERROR[scheme];
  const info = primary;

  const skeleton = mixHex(border, container, 0.4);
  const overlay = withAlpha('#000000', scheme === 'dark' ? 0.55 : 0.45);
  const codeBg = scheme === 'dark' ? mixHex(container, '#000000', 0.35) : '#0F172A';
  const codeText = scheme === 'dark' ? textPrimary : '#E2E8F0';

  const tokens: ThemeTokens = {
    bgLayout: background,
    bgContainer: container,
    bgElevated,
    bgSidebar,
    bgHeader,
    textPrimary,
    textSecondary: textSecondary.color,
    textDisabled,
    textHeader,
    border,
    primary,
    primaryHover,
    primaryActive,
    primaryText,
    bgHover,
    bgActive,
    bgSelected,
    focus: primary,
    success,
    warning,
    error,
    info,
    skeleton,
    overlay,
    codeBg,
    codeText,
  };

  if (hexLuminance(background) > 0.9 && scheme === 'dark') {
    warnings.push('深色基调下背景过亮，界面可能刺眼');
  }
  if (hexLuminance(background) < 0.08 && scheme === 'light') {
    warnings.push('浅色基调下背景过暗，已尽量保证文字可读');
  }

  return { seed: { ...seed, text: textPrimary }, tokens, warnings, errors };
}
