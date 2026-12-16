import React, { useRef, type HTMLAttributes, type PointerEvent } from 'react';

export type GlassVariant = 'surface' | 'floating' | 'sheet' | 'well';

export interface GlassCardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: GlassVariant;
  interactive?: boolean;
  children: React.ReactNode;
}

const VARIANT_CLASS: Record<GlassVariant, string> = {
  surface: 'apple-surface',
  floating: 'apple-glass',
  sheet: 'apple-glass-sheet',
  well: 'apple-well',
};

/**
 * Borderless Apple iOS 26 / visionOS Liquid Glass primitive.
 * Zero colored borders; relies purely on high-saturation optical backdrop blur,
 * neutral frosted tint, and razor-thin 0.5px top specular inset hairline.
 */
export const GlassCard: React.FC<GlassCardProps> = ({
  variant = 'surface',
  interactive = false,
  className = '',
  onPointerMove,
  children,
  ...rest
}) => {
  const ref = useRef<HTMLDivElement>(null);

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (interactive && ref.current) {
      const rect = ref.current.getBoundingClientRect();
      ref.current.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      ref.current.style.setProperty('--my', `${e.clientY - rect.top}px`);
    }
    onPointerMove?.(e);
  };

  return (
    <div
      ref={ref}
      onPointerMove={interactive ? handlePointerMove : onPointerMove}
      className={[
        VARIANT_CLASS[variant],
        interactive ? 'apple-interactive' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {interactive && <div className="apple-glint-layer" aria-hidden="true" />}
      <div className="relative z-[2] h-full w-full">{children}</div>
    </div>
  );
};

export default GlassCard;
