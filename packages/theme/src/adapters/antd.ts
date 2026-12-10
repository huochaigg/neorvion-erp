import { theme as antdTheme, type ThemeConfig } from 'antd';
import type { ColorScheme, ThemeTokens } from '../types';

export interface AntdThemeAdapterOptions {
  /** Ant Design CSS 变量前缀，统一为 nv，避免各应用各自一份。 */
  cssVarPrefix?: string;
  borderRadius?: number;
  controlHeight?: number;
}

/**
 * 将语义 token 映射到 Ant Design 6 ThemeConfig。
 * 使用 cssVar + algorithm，浮层（Modal / Drawer / Message）跟随同一套 token。
 */
export function createAntdThemeConfig(
  tokens: ThemeTokens,
  colorScheme: ColorScheme,
  options: AntdThemeAdapterOptions = {},
): ThemeConfig {
  const prefix = options.cssVarPrefix ?? 'nv';
  const borderRadius = options.borderRadius ?? 6;
  return {
    cssVar: { prefix, key: 'nv-theme' },
    algorithm: colorScheme === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: tokens.primary,
      colorSuccess: tokens.success,
      colorWarning: tokens.warning,
      colorError: tokens.error,
      colorInfo: tokens.info,
      colorText: tokens.textPrimary,
      colorTextSecondary: tokens.textSecondary,
      colorTextDisabled: tokens.textDisabled,
      colorBorder: tokens.border,
      colorBorderSecondary: tokens.border,
      colorBgLayout: tokens.bgLayout,
      colorBgContainer: tokens.bgContainer,
      colorBgElevated: tokens.bgElevated,
      colorBgSpotlight: tokens.bgElevated,
      colorFillTertiary: tokens.bgHover,
      colorFillQuaternary: tokens.bgHover,
      colorPrimaryBg: tokens.bgSelected,
      colorPrimaryBgHover: tokens.bgHover,
      colorLink: tokens.primary,
      colorLinkHover: tokens.primaryHover,
      colorLinkActive: tokens.primaryActive,
      colorPrimaryText: tokens.primary,
      borderRadius,
      controlHeight: options.controlHeight ?? 32,
      fontFamily: 'inherit',
    },
    components: {
      Layout: {
        headerBg: tokens.bgHeader,
        headerColor: tokens.textHeader,
        siderBg: tokens.bgSidebar,
        bodyBg: tokens.bgLayout,
        headerHeight: 56,
        triggerBg: tokens.bgSidebar,
        triggerColor: tokens.textPrimary,
      },
      Menu: {
        itemBg: tokens.bgSidebar,
        subMenuItemBg: tokens.bgSidebar,
        itemColor: tokens.textPrimary,
        itemHoverBg: tokens.bgHover,
        itemSelectedBg: tokens.bgSelected,
        itemSelectedColor: tokens.primary,
        itemActiveBg: tokens.bgActive,
      },
      Button: {
        primaryShadow: 'none',
        defaultShadow: 'none',
        dangerShadow: 'none',
      },
      Drawer: {
        colorBgElevated: tokens.bgElevated,
      },
      Modal: {
        contentBg: tokens.bgElevated,
        headerBg: tokens.bgElevated,
        footerBg: tokens.bgElevated,
      },
      Tooltip: {
        colorBgSpotlight: colorScheme === 'dark' ? tokens.bgElevated : tokens.textPrimary,
      },
      Dropdown: {
        colorBgElevated: tokens.bgElevated,
      },
      Message: {
        contentBg: tokens.bgElevated,
      },
      Notification: {
        colorBgElevated: tokens.bgElevated,
      },
      Table: {
        headerBg: tokens.bgElevated,
        rowHoverBg: tokens.bgHover,
        rowSelectedBg: tokens.bgSelected,
      },
      Card: {
        colorBgContainer: tokens.bgContainer,
      },
    },
  };
}
