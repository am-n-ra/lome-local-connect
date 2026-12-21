type OmniLogoProps = {
  size?: number;
  className?: string;
  animated?: boolean;
  label?: string;
};

/**
 * Logo officiel 3D Eye-Pin Omni original (/omni-logo-compact.png).
 */
export function OmniLogo({ size = 28, className = '', animated = false, label = 'Omni' }: OmniLogoProps) {
  return (
    <img
      src="/omni-logo-compact.png"
      alt={label}
      width={size}
      height={size}
      decoding="async"
      className={`omni-brand-logo${animated ? ' omni-logo-pulse' : ''}${className ? ` ${className}` : ''}`}
    />
  );
}
