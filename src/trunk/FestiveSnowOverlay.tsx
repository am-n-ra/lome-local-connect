import { useState } from 'react';

const FLAKES = [
  { left: '4%', size: 5, duration: '14s', delay: '0s', gold: false },
  { left: '11%', size: 4, duration: '18s', delay: '2.1s', gold: true },
  { left: '18%', size: 6, duration: '16s', delay: '1.0s', gold: false },
  { left: '26%', size: 4, duration: '20s', delay: '4.2s', gold: false },
  { left: '35%', size: 5, duration: '15s', delay: '0.7s', gold: true },
  { left: '44%', size: 4, duration: '19s', delay: '3.1s', gold: false },
  { left: '53%', size: 6, duration: '17s', delay: '4.9s', gold: false },
  { left: '62%', size: 4, duration: '14s', delay: '1.8s', gold: true },
  { left: '70%', size: 5, duration: '21s', delay: '2.6s', gold: false },
  { left: '78%', size: 4, duration: '16s', delay: '0.4s', gold: false },
  { left: '86%', size: 6, duration: '18s', delay: '3.6s', gold: true },
  { left: '93%', size: 4, duration: '15s', delay: '5.8s', gold: false },
  { left: '97%', size: 5, duration: '17s', delay: '1.3s', gold: false },
];

export function FestiveSnowOverlay() {
  const [leftShift, setLeftShift] = useState(0);
  const [rightShift, setRightShift] = useState(0);

  const nudgeLeft = () => {
    setLeftShift((cur) => (cur === 0 ? -18 : 0));
    window.setTimeout(() => setLeftShift(0), 650);
  };

  const nudgeRight = () => {
    setRightShift((cur) => (cur === 0 ? 18 : 0));
    window.setTimeout(() => setRightShift(0), 650);
  };

  return (
    <div className="festive-snow-layer" aria-hidden="true">
      {FLAKES.map((flake, idx) => (
        <span
          key={idx}
          className={`festive-flake${flake.gold ? ' gold' : ''}`}
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            animationDuration: flake.duration,
            animationDelay: flake.delay,
          }}
        />
      ))}
      <div
        className="snow-pile snow-pile-left"
        style={{ transform: `translate3d(${leftShift}px, ${leftShift !== 0 ? 4 : 0}px, 0) scale(${leftShift !== 0 ? 1.06 : 1})` }}
        onPointerEnter={nudgeLeft}
        onTouchStart={nudgeLeft}
      />
      <div
        className="snow-pile snow-pile-right"
        style={{ transform: `translate3d(${rightShift}px, ${rightShift !== 0 ? 4 : 0}px, 0) scale(${rightShift !== 0 ? 1.06 : 1})` }}
        onPointerEnter={nudgeRight}
        onTouchStart={nudgeRight}
      />
    </div>
  );
}
