import type { Locale } from 'antd/es/locale';
import type { ReactNode } from 'react';
import type { ThemeRuntimeMode } from '../types';
import type { ThemeEventBus } from '../wujie/events';
import { ThemeProvider } from './ThemeProvider';
import { ThemedConfigProvider } from './ThemedConfigProvider';

export interface NeorvionThemeRootProps {
  appName: string;
  mode?: ThemeRuntimeMode | 'auto';
  children: ReactNode;
  hostBus?: ThemeEventBus | null;
  locale?: Locale;
  getPopupContainer?: (node?: HTMLElement) => HTMLElement;
  borderRadius?: number;
  controlHeight?: number;
  className?: string;
}

/** 主题状态 + Ant Design 适配的组合入口，避免各应用重复接线。 */
export function NeorvionThemeRoot({
  appName,
  mode = 'auto',
  children,
  hostBus = null,
  locale,
  getPopupContainer,
  borderRadius,
  controlHeight,
  className,
}: NeorvionThemeRootProps) {
  return (
    <ThemeProvider appName={appName} mode={mode} hostBus={hostBus}>
      <ThemedConfigProvider
        locale={locale}
        getPopupContainer={getPopupContainer}
        borderRadius={borderRadius}
        controlHeight={controlHeight}
        className={className}
      >
        {children}
      </ThemedConfigProvider>
    </ThemeProvider>
  );
}
