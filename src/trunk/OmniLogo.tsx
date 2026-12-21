import { useId } from 'react';

type OmniLogoProps = {
  size?: number;
  className?: string;
  animated?: boolean;
  label?: string;
};

/**
 * Logo officiel 3D Eye-Pin Omni — géométrie sculptée (pin + œil central + reflet émeraude).
 */
export function OmniLogo({ size = 28, className = '', animated = false, label = 'Omni' }: OmniLogoProps) {
  const uid = useId().replace(/:/g, '');
  const pinGrad = `omni-pin-${uid}`;
  const eyeGrad = `omni-eye-${uid}`;
  const irisGrad = `omni-iris-${uid}`;
  const rimGrad = `omni-rim-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role="img"
      aria-label={label}
      className={`${animated ? 'omni-logo-pulse' : ''} ${className}`.trim()}
    >
      <defs>
        <linearGradient id={pinGrad} x1="12" y1="6" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#262A31" />
          <stop offset="52%" stopColor="#0B0C0E" />
          <stop offset="100%" stopColor="#000000" />
        </linearGradient>
        <linearGradient id={rimGrad} x1="18" y1="8" x2="46" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.04" />
        </linearGradient>
        <radialGradient id={eyeGrad} cx="50%" cy="46%" r="54%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="72%" stopColor="#ECEEF0" />
          <stop offset="100%" stopColor="#CFD4DC" />
        </radialGradient>
        <radialGradient id={irisGrad} cx="42%" cy="38%" r="60%">
          <stop offset="0%" stopColor="#2CC095" />
          <stop offset="58%" stopColor="#1E8E6E" />
          <stop offset="100%" stopColor="#0F4E3C" />
        </radialGradient>
      </defs>

      {/* Soft ground shadow */}
      <ellipse cx="32" cy="58.5" rx="11" ry="3" fill="#0B0C0E" fillOpacity="0.18" />

      {/* 3D sculpted location pin */}
      <path
        d="M32 5C19.85 5 10 14.72 10 26.72C10 39.2 25.1 52.1 30.25 56.25C31.28 57.08 32.72 57.08 33.75 56.25C38.9 52.1 54 39.2 54 26.72C54 14.72 44.15 5 32 5Z"
        fill={`url(#${pinGrad})`}
      />

      {/* Specular rim highlight */}
      <path
        d="M32 6.8C20.85 6.8 11.8 15.72 11.8 26.72C11.8 32.6 15.2 38.6 19.8 43.9"
        stroke={`url(#${rimGrad})`}
        strokeWidth="1.6"
        strokeLinecap="round"
      />

      {/* Sculpted eye aperture */}
      <path
        d="M17.5 26.5C21.3 20.6 26.2 17.6 32 17.6C37.8 17.6 42.7 20.6 46.5 26.5C42.7 32.4 37.8 35.4 32 35.4C26.2 35.4 21.3 32.4 17.5 26.5Z"
        fill={`url(#${eyeGrad})`}
      />

      {/* Emerald iris */}
      <circle cx="32" cy="26.5" r="6.8" fill={`url(#${irisGrad})`} />

      {/* Deep obsidian pupil */}
      <circle cx="32" cy="26.5" r="3.1" fill="#0B0C0E" />

      {/* Specular eye catchlight */}
      <circle cx="29.4" cy="24.2" r="1.4" fill="#FFFFFF" fillOpacity="0.92" />
      <circle cx="34.2" cy="28.6" r="0.65" fill="#FFFFFF" fillOpacity="0.6" />
    </svg>
  );
}
