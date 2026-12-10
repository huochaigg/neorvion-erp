import { Button, Drawer, message, Select, Space, Switch } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { RECOMMENDED_BACKGROUNDS, RECOMMENDED_PRIMARIES } from '../constants';
import { DEFAULT_THEME_PREFERENCE } from '../preference';
import { THEME_PRESETS } from '../presets';
import { resolveTheme, readSystemColorScheme } from '../resolve';
import type { ColorScheme, CustomThemeDraft, ThemePreference, ThemePresetId } from '../types';
import { ThemeColorPicker } from './ThemeColorPicker';
import { ThemePresetCard } from './ThemePresetCard';
import { ThemePreview } from './ThemePreview';
import { useTheme } from './useTheme';

export interface ThemeSettingsProps {
  open: boolean;
  onClose: () => void;
}

function draftFromPreference(preference: ThemePreference): CustomThemeDraft {
  if (preference.custom) {
    return { ...preference.custom };
  }
  const preset = THEME_PRESETS.find((item) => item.id === preference.presetId) ?? THEME_PRESETS[0];
  return {
    background: preset.seed.background,
    container: preset.seed.container,
    text: preset.seed.text,
    primary: preset.seed.primary,
    colorScheme: preset.seed.colorScheme,
  };
}

export function ThemeSettings({ open, onClose }: ThemeSettingsProps) {
  const { manager, resolved, canEdit, apply, cancelPreview, resetToDefault } = useTheme();
  // 必须立刻取值：useState(fn) 会把函数当惰性初始化器调用，类方法会丢失 this。
  const [preference, setPreference] = useState<ThemePreference>(() => manager.getAppliedPreference());
  const [advanced, setAdvanced] = useState(false);
  const customEnabled = preference.presetId === 'custom';

  useEffect(() => {
    if (open) {
      setPreference(manager.getAppliedPreference());
      setAdvanced(Boolean(manager.getAppliedPreference().custom?.container));
    }
  }, [manager, open]);

  const previewResolved = useMemo(
    () =>
      resolveTheme({
        preference,
        systemScheme: readSystemColorScheme(),
        revision: resolved.revision,
        originId: resolved.originId,
        source: 'standalone',
      }),
    [preference, resolved.originId, resolved.revision],
  );

  useEffect(() => {
    if (!open || !canEdit) {
      return;
    }
    manager.preview(preference);
  }, [canEdit, manager, open, preference]);

  const closeAndRevert = () => {
    cancelPreview();
    onClose();
  };

  const onApply = () => {
    const result = apply(preference);
    if (!result.ok) {
      message.error(result.errors[0] ?? '主题未应用');
      return;
    }
    if (result.warnings.length) {
      message.warning(result.warnings[0]);
    } else {
      message.success('主题已应用');
    }
    onClose();
  };

  const patchCustom = (patch: Partial<CustomThemeDraft>) => {
    const current = draftFromPreference(preference);
    setPreference({
      ...preference,
      followSystem: false,
      presetId: 'custom',
      custom: { ...current, ...patch },
    });
  };

  const custom = draftFromPreference(preference);

  return (
    <Drawer
      title="主题设置"
      open={open}
      onClose={closeAndRevert}
      width={420}
      destroyOnHidden
      footer={
        canEdit ? (
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Button
              onClick={() => {
                const result = resetToDefault();
                setPreference(result.resolved.preference);
              }}
            >
              恢复默认
            </Button>
            <Space>
              <Button onClick={closeAndRevert}>取消</Button>
              <Button type="primary" onClick={onApply}>
                应用主题
              </Button>
            </Space>
          </Space>
        ) : null
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <div style={{ fontSize: 12, color: 'var(--nv-text-secondary)' }}>当前主题</div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>
            {previewResolved.presetId === 'custom'
              ? '自定义主题'
              : (THEME_PRESETS.find((item) => item.id === previewResolved.presetId)?.name ??
                '经典浅色')}
            {preference.followSystem ? ' · 跟随系统' : ''}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>跟随系统</span>
          <Switch
            checked={preference.followSystem}
            disabled={!canEdit}
            onChange={(checked) => {
              setPreference({ ...preference, followSystem: checked });
            }}
          />
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 10,
          }}
        >
          {THEME_PRESETS.map((preset) => (
            <ThemePresetCard
              key={preset.id}
              preset={preset}
              selected={!customEnabled && preference.presetId === preset.id && !preference.followSystem}
              disabled={!canEdit}
              onSelect={(id: ThemePresetId) => {
                setPreference({
                  followSystem: false,
                  schemaVersion: 1,
                  presetId: id,
                  custom: preference.custom,
                });
              }}
            />
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>自定义主题</span>
          <Switch
            checked={customEnabled}
            disabled={!canEdit}
            onChange={(checked) => {
              if (checked) {
                setPreference({
                  schemaVersion: 1,
                  followSystem: false,
                  presetId: 'custom',
                  custom: draftFromPreference(preference),
                });
                return;
              }
              setPreference({ ...DEFAULT_THEME_PREFERENCE });
            }}
          />
        </div>

        {customEnabled ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ThemeColorPicker
              label="页面背景"
              value={custom.background}
              disabled={!canEdit}
              swatches={RECOMMENDED_BACKGROUNDS[custom.colorScheme]}
              onChange={(background) => patchCustom({ background })}
            />
            <ThemeColorPicker
              label="品牌主题色"
              value={custom.primary}
              disabled={!canEdit}
              swatches={RECOMMENDED_PRIMARIES}
              onChange={(primary) => patchCustom({ primary })}
            />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>高级设置</span>
              <Switch checked={advanced} onChange={setAdvanced} disabled={!canEdit} />
            </div>
            {advanced ? (
              <>
                <div>
                  <div style={{ marginBottom: 6, fontSize: 13, color: 'var(--nv-text-secondary)' }}>
                    浅色 / 深色基调
                  </div>
                  <Select<ColorScheme>
                    value={custom.colorScheme}
                    disabled={!canEdit}
                    style={{ width: '100%' }}
                    options={[
                      { value: 'light', label: '浅色' },
                      { value: 'dark', label: '深色' },
                    ]}
                    onChange={(colorScheme) => patchCustom({ colorScheme })}
                  />
                </div>
                <ThemeColorPicker
                  label="容器背景"
                  value={custom.container ?? custom.background}
                  disabled={!canEdit}
                  swatches={RECOMMENDED_BACKGROUNDS[custom.colorScheme]}
                  onChange={(container) => patchCustom({ container })}
                />
                <ThemeColorPicker
                  label="文字颜色"
                  value={custom.text ?? '#303846'}
                  disabled={!canEdit}
                  onChange={(text) => patchCustom({ text })}
                />
              </>
            ) : null}
          </div>
        ) : null}

        <ThemePreview resolved={previewResolved} />
      </div>
    </Drawer>
  );
}
