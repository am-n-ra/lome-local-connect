import { OmniLogo } from './OmniLogo';

/**
 * Bonnet de Noël SVG léger et soigné, posé sur le logo ou les en-têtes festifs.
 * L'animation de balancement s'éteint automatiquement sous prefers-reduced-motion.
 */
export function SantaHat({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`santa-hat-svg${className ? ` ${className}` : ''}`}
      width={size}
      height={size}
      viewBox="0 0 36 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6 21C7.5 11.5 14 5.5 22.5 5.5C27.2 5.5 30.8 8.2 31.6 13.8L27.5 15.2C26.7 12.1 24.7 10.6 22.2 10.9C19.6 11.2 18.6 14.5 20.5 20.5L6 21Z"
        fill="#b91c1c"
      />
      <path
        d="M6.8 20.2C8.8 14 13.5 9.2 19.6 7.7C17 11.2 16 15.6 16.5 20.3L6.8 20.2Z"
        fill="#991b1b"
        opacity="0.35"
      />
      <rect x="3.5" y="19" width="21" height="6.2" rx="3.1" fill="#fbfaf6" stroke="#e3dfd7" strokeWidth="1" />
      <path d="M5 18.6H23" stroke="#d4a62a" strokeWidth="1.2" strokeLinecap="round" opacity="0.7" />
      <circle className="santa-hat-pom" cx="30.5" cy="15.8" r="3.6" fill="#fbfaf6" stroke="#e3dfd7" strokeWidth="1" />
    </svg>
  );
}

/**
 * Logo officiel Omni coiffé d'un discret bonnet de Noël pour la saison des fêtes.
 */
export function FestiveOmniLogo({ size = 30, className = '' }: { size?: number; className?: string }) {
  const hatSize = Math.round(size * 0.72);
  return (
    <span className={`brand-hat-wrap${className ? ` ${className}` : ''}`}>
      <OmniLogo size={size} />
      <SantaHat size={hatSize} className="brand-hat-on-logo" />
    </span>
  );
}

const SHEET_FLAKES = [
  { left: '7%', size: 4, duration: '7.5s', delay: '0s' },
  { left: '19%', size: 3, duration: '9.2s', delay: '1.1s' },
  { left: '34%', size: 5, duration: '8.4s', delay: '0.4s' },
  { left: '51%', size: 3, duration: '10.1s', delay: '2.0s' },
  { left: '66%', size: 4, duration: '7.8s', delay: '1.4s' },
  { left: '79%', size: 5, duration: '9.0s', delay: '0.6s' },
  { left: '91%', size: 3, duration: '8.2s', delay: '2.4s' },
];

/**
 * Fine chute de neige décorative en haut des feuilles festives (non interactive).
 */
export function SheetSnowStrip() {
  return (
    <div className="sheet-snow-layer" aria-hidden="true">
      {SHEET_FLAKES.map((flake, idx) => (
        <span
          key={idx}
          className="sheet-flake"
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            animationDuration: flake.duration,
            animationDelay: flake.delay,
          }}
        />
      ))}
    </div>
  );
}
