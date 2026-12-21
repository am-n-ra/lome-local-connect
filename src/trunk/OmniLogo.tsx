interface OmniLogoProps {
  size?: number;
  className?: string;
  alt?: string;
}

/**
 * Real 3D Eye-Pin Omni logo asset, replacing placeholder letter badges.
 */
export function OmniLogo({ size = 32, className = '', alt = 'Omni' }: OmniLogoProps) {
  return (
    <img
      src="/omni-logo-compact.png"
      alt={alt}
      width={size}
      height={size}
      decoding="async"
      className={`omni-brand-logo${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
    />
  );
}
