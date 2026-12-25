const FLAKES = [
  { left: '6%', size: 5, duration: 15, delay: 0 },
  { left: '14%', size: 4, duration: 19, delay: 2.4 },
  { left: '22%', size: 6, duration: 17, delay: 1.1 },
  { left: '31%', size: 4, duration: 21, delay: 4.5 },
  { left: '40%', size: 5, duration: 16, delay: 0.7 },
  { left: '49%', size: 4, duration: 20, delay: 3.3 },
  { left: '58%', size: 6, duration: 18, delay: 5.1 },
  { left: '67%', size: 4, duration: 15, delay: 1.9 },
  { left: '75%', size: 5, duration: 22, delay: 2.8 },
  { left: '84%', size: 4, duration: 17, delay: 0.4 },
  { left: '92%', size: 6, duration: 19, delay: 3.9 },
  { left: '96%', size: 4, duration: 16, delay: 6.2 },
];

export function FestiveSnowOverlay() {
  return (
    <div className="festive-snow-layer" aria-hidden="true">
      {FLAKES.map((flake, idx) => (
        <span
          key={idx}
          className="festive-flake"
          style={{
            left: flake.left,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
