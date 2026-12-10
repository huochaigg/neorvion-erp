import { App as AntdApp, ConfigProvider } from 'antd';
import type { Locale } from 'antd/es/locale';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { createAntdThemeConfig } from '../adapters/antd';
import { useTheme } from './useTheme';

export interface ThemedConfigProviderProps {
  children: ReactNode;
  locale?: Locale;
  getPopupContainer?: (node?: HTMLElement) => HTMLElement;
  borderRadius?: number;
  controlHeight?: number;
  className?: string;
}

export function ThemedConfigProvider({
  children,
  locale = zhCN,
  getPopupContainer,
  borderRadius,
  controlHeight,
  className,
}: ThemedConfigProviderProps) {
  const { resolved } = useTheme();
  const theme = useMemo(
    () =>
      createAntdThemeConfig(resolved.tokens, resolved.colorScheme, {
        borderRadius,
        controlHeight,
      }),
    [borderRadius, controlHeight, resolved.colorScheme, resolved.tokens],
  );
  const appStyle = {
    ['--nv-bg-selected' as string]: resolved.tokens.bgSelected,
    minHeight: '100%',
  } as CSSProperties;

  return (
    <ConfigProvider locale={locale} theme={theme} getPopupContainer={getPopupContainer}>
      <AntdApp className={className} style={appStyle}>
        {children}
      </AntdApp>
    </ConfigProvider>
  );
}
