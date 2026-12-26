import type { HTMLAttributes, ReactNode } from 'react';

export type GlassPanelVariant = 'glass' | 'elevated' | 'solid';
export type GlassPanelPadding = 'none' | 'sm' | 'md' | 'lg';

interface GlassPanelProps extends HTMLAttributes<HTMLElement> {
  variant?: GlassPanelVariant;
  padding?: GlassPanelPadding;
  as?: 'div' | 'section' | 'article' | 'aside';
  children: ReactNode;
}

const VARIANT_CLASSES: Record<GlassPanelVariant, string> = {
  glass: 'rf-glass',
  elevated: 'rf-glass-elevated',
  solid: 'rf-glass-solid',
};

const PADDING_CLASSES: Record<GlassPanelPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

/**
 * Shared spatial surface primitive.
 * Use variant="solid" when layering directly over active WebGL canvases to avoid
 * software-WebGL stalls caused by backdrop-filter.
 */
export function GlassPanel({
  variant = 'glass',
  padding = 'md',
  as = 'div',
  className = '',
  children,
  ...rest
}: GlassPanelProps) {
  const Component = as;
  return (
    <Component
      className={`rounded-xl ${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {children}
    </Component>
  );
}
