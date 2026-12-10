import type { ResolvedTheme } from '../types';

interface ThemePreviewProps {
  resolved: ResolvedTheme;
}

export function ThemePreview({ resolved }: ThemePreviewProps) {
  const { tokens } = resolved;
  return (
    <div
      style={{
        border: `1px solid ${tokens.border}`,
        borderRadius: 10,
        overflow: 'hidden',
        background: tokens.bgLayout,
        color: tokens.textPrimary,
      }}
    >
      <div
        style={{
          height: 36,
          background: tokens.bgHeader,
          color: tokens.textHeader,
          display: 'flex',
          alignItems: 'center',
          padding: '0 12px',
          fontSize: 12,
        }}
      >
        Neorvion · {resolved.presetId === 'custom' ? '自定义主题' : '实时预览'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', minHeight: 120 }}>
        <div
          style={{
            background: tokens.bgSidebar,
            borderRight: `1px solid ${tokens.border}`,
            padding: 10,
            fontSize: 11,
            color: tokens.textSecondary,
          }}
        >
          导航
          <div
            style={{
              marginTop: 8,
              borderRadius: 6,
              background: tokens.bgSelected,
              color: tokens.primary,
              padding: '4px 6px',
            }}
          >
            当前页
          </div>
        </div>
        <div style={{ padding: 10 }}>
          <div
            style={{
              background: tokens.bgContainer,
              border: `1px solid ${tokens.border}`,
              borderRadius: 8,
              padding: 10,
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4 }}>卡片标题</div>
            <div style={{ fontSize: 12, color: tokens.textSecondary, marginBottom: 10 }}>
              次要文字与边框会随主题一起变化
            </div>
            <span
              style={{
                display: 'inline-block',
                background: tokens.primary,
                color: tokens.primaryText,
                borderRadius: 6,
                fontSize: 12,
                padding: '4px 10px',
              }}
            >
              品牌按钮
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
