import { deriveTokens } from './color/derive';
import { DEFAULT_PRESET_ID } from './constants';
import type { ThemePreset, ThemePresetId, ThemeSeed } from './types';

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'classic-light',
    name: '经典浅色',
    description: '默认浅色主题，接近 Ant Design 经典蓝。',
    seed: {
      background: '#F5F7FA',
      container: '#FFFFFF',
      text: '#303846',
      primary: '#1677FF',
      colorScheme: 'light',
    },
  },
  {
    id: 'soft-light',
    name: '柔和浅色',
    description: '低饱和灰绿，适合长时间阅读。',
    seed: {
      background: '#EAEDEB',
      container: '#F5F5F0',
      text: '#3D4642',
      primary: '#568575',
      colorScheme: 'light',
    },
  },
  {
    id: 'soft-dark',
    name: '柔和深色',
    description: '跟随系统时的默认深色。',
    seed: {
      background: '#181A1F',
      container: '#22252B',
      text: '#D5D9E0',
      primary: '#779DEC',
      colorScheme: 'dark',
    },
  },
  {
    id: 'graphite',
    name: '石墨黑',
    description: '中性深灰，强调内容本身。',
    seed: {
      background: '#141414',
      container: '#202020',
      text: '#D9D9D9',
      primary: '#8B9FC8',
      colorScheme: 'dark',
    },
  },
  {
    id: 'ocean',
    name: '深海蓝',
    description: '深蓝底与亮蓝品牌色。',
    seed: {
      background: '#111827',
      container: '#1E293B',
      text: '#D7E0ED',
      primary: '#60A5FA',
      colorScheme: 'dark',
    },
  },
  {
    id: 'warm-gray',
    name: '暖灰护眼',
    description: '暖纸色背景，降低蓝光刺激。',
    seed: {
      background: '#E8E3D9',
      container: '#F3EFE6',
      text: '#514B42',
      primary: '#9B7955',
      colorScheme: 'light',
    },
  },
];

const PRESET_MAP = new Map(THEME_PRESETS.map((item) => [item.id, item]));

export function getThemePreset(id: string): ThemePreset | undefined {
  return PRESET_MAP.get(id as Exclude<ThemePresetId, 'custom'>);
}

export function isBuiltInPresetId(id: string): id is Exclude<ThemePresetId, 'custom'> {
  return PRESET_MAP.has(id as Exclude<ThemePresetId, 'custom'>);
}

export function getPresetSeed(id: Exclude<ThemePresetId, 'custom'>): ThemeSeed {
  return (getThemePreset(id) ?? getThemePreset(DEFAULT_PRESET_ID)!).seed;
}

export function defaultThemeSeed(): ThemeSeed {
  return getPresetSeed(DEFAULT_PRESET_ID);
}

export function listPresetTokens() {
  return THEME_PRESETS.map((preset) => ({
    ...preset,
    tokens: deriveTokens(preset.seed).tokens,
  }));
}
