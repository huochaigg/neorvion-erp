import type { CSSProperties } from 'react';
import { deriveTokens } from '../color/derive';
import type { ThemePreset, ThemePresetId } from '../types';

interface ThemePresetCardProps {
  preset: ThemePreset;
  selected: boolean;
  disabled?: boolean;
  onSelect: (id: ThemePresetId) => void;
}

export function ThemePresetCard({ preset, selected, disabled, onSelect }: ThemePresetCardProps) {
  const tokens = deriveTokens(preset.seed).tokens;
  const frame: CSSProperties = {
    border: selected ? `2px solid ${tokens.primary}` : `1px solid ${tokens.border}`,
    background: tokens.bgLayout,
    color: tokens.textPrimary,
    borderRadius: 10,
    overflow: 'hidden',
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.55 : 1,
    textAlign: 'left',
    padding: 0,
    width: '100%',
  };
  return (
    <button
      type="button"
      style={frame}
      disabled={disabled}
      onClick={() => onSelect(preset.id)}
      aria-pressed={selected}
    >
      <div
        style={{
          height: 72,
          display: 'grid',
          gridTemplateColumns: '22px 1fr',
          background: tokens.bgLayout,
        }}
      >
        <div style={{ background: tokens.bgHeader }} />
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div style={{ height: 14, background: tokens.bgHeader }} />
          <div style={{ flex: 1, display: 'flex', padding: 6, gap: 6 }}>
            <div
              style={{
                width: 22,
                borderRadius: 4,
                background: tokens.bgSidebar,
                border: `1px solid ${tokens.border}`,
              }}
            />
            <div
              style={{
                flex: 1,
                borderRadius: 4,
                background: tokens.bgContainer,
                border: `1px solid ${tokens.border}`,
                padding: 6,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <span
                style={{
                  display: 'block',
                  height: 6,
                  width: '70%',
                  borderRadius: 99,
                  background: tokens.textPrimary,
                  opacity: 0.85,
                }}
              />
              <span
                style={{
                  display: 'inline-block',
                  height: 10,
                  width: 28,
                  borderRadius: 3,
                  background: tokens.primary,
                }}
              />
            </div>
          </div>
        </div>
      </div>
      <div style={{ padding: '8px 10px 10px' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: tokens.textPrimary }}>{preset.name}</div>
        <div style={{ marginTop: 2, fontSize: 11, color: tokens.textSecondary }}>{preset.description}</div>
      </div>
    </button>
  );
}
