import { BgColorsOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useState } from 'react';
import { canEditTheme } from '../runtime';
import { ThemeSettings } from './ThemeSettings';
import { useOptionalThemeManager } from './useTheme';

interface ThemeSettingsTriggerProps {
  /** icon：顶栏调色盘；button：独立运行调试条。 */
  variant?: 'icon' | 'button';
  className?: string;
}

export function ThemeSettingsTrigger({ variant = 'icon', className }: ThemeSettingsTriggerProps) {
  const manager = useOptionalThemeManager();
  const [open, setOpen] = useState(false);
  if (!manager || !canEditTheme(manager.mode)) {
    return null;
  }
  return (
    <>
      <Button
        type={variant === 'icon' ? 'text' : 'default'}
        aria-label="主题设置"
        icon={<BgColorsOutlined />}
        onClick={() => setOpen(true)}
        className={className}
      >
        {variant === 'button' ? '主题' : null}
      </Button>
      <ThemeSettings open={open} onClose={() => setOpen(false)} />
    </>
  );
}
