import { Sparkles } from 'lucide-react';

export function BrandMark({ size = 36 }: { size?: number }) {
  const icon = Math.max(14, Math.round(size * 0.52));
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.32),
        color: 'var(--nv-primary-text)',
        background: 'linear-gradient(135deg, var(--nv-primary) 0%, var(--nv-primary-hover) 100%)',
        boxShadow: '0 8px 20px color-mix(in srgb, var(--nv-primary) 28%, transparent)',
      }}
    >
      <Sparkles size={icon} strokeWidth={2.2} color="#fff" fill="none" />
    </span>
  );
}
