import { ColorPicker, Input, Space } from 'antd';
import type { Color } from 'antd/es/color-picker';
import { normalizeHex } from '../color/parse';

interface ThemeColorPickerProps {
  label: string;
  value: string;
  disabled?: boolean;
  swatches?: readonly string[];
  onChange: (hex: string) => void;
}

function toHex(color: Color | string): string {
  if (typeof color === 'string') {
    return normalizeHex(color) ?? color;
  }
  return normalizeHex(color.toHexString()) ?? color.toHexString();
}

export function ThemeColorPicker({
  label,
  value,
  disabled,
  swatches = [],
  onChange,
}: ThemeColorPickerProps) {
  return (
    <div>
      <div style={{ marginBottom: 6, fontSize: 13, color: 'var(--nv-text-secondary)' }}>{label}</div>
      <Space.Compact style={{ width: '100%' }}>
        <ColorPicker
          value={value}
          disabled={disabled}
          disabledAlpha
          presets={
            swatches.length
              ? [{ label: '推荐色板', colors: [...swatches] }]
              : undefined
          }
          onChange={(color) => {
            onChange(toHex(color));
          }}
        />
        <Input
          value={value}
          disabled={disabled}
          maxLength={7}
          onChange={(event) => {
            const next = event.target.value.trim();
            if (next === '' || next.startsWith('#')) {
              onChange(next.toUpperCase());
            } else {
              onChange(`#${next.toUpperCase()}`);
            }
          }}
          placeholder="#1677FF"
        />
      </Space.Compact>
      {swatches.length ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {swatches.map((color) => (
            <button
              key={color}
              type="button"
              disabled={disabled}
              aria-label={color}
              onClick={() => onChange(color)}
              style={{
                width: 18,
                height: 18,
                borderRadius: 4,
                background: color,
                border:
                  color.toUpperCase() === value.toUpperCase()
                    ? '2px solid var(--nv-primary)'
                    : '1px solid var(--nv-border)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                padding: 0,
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
