import { useMemo } from 'react';
import type { FestiveLevel } from './types';

export function FestiveOverlay({ level }: { level: FestiveLevel }) {
  const flakes = useMemo(() => {
    const count = level === 'full' ? 24 : level === 'subtle' ? 10 : 0;
    return Array.from({ length: count }, (_, idx) => {
      const left = ((idx * 37.3 + 9) % 98) + 1;
      const size = 4 + (idx % 4) * 2;
      const duration = 11 + (idx % 6) * 2.2;
      const delay = -(idx * 1.45);
      const drift = idx % 2 === 0 ? 22 : -18;
      return { idx, left, size, duration, delay, drift };
    });
  }, [level]);

  if (level === 'off' || flakes.length === 0) return null;

  return (
    <div className="om-snow-layer" aria-hidden="true">
      {flakes.map((f) => (
        <span
          key={f.idx}
          className="om-snowflake"
          style={
            {
              left: `${f.left}%`,
              width: `${f.size}px`,
              height: `${f.size}px`,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              '--drift': `${f.drift}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
