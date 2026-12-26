import { useEffect, useRef } from 'react';

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  wobble: number;
  wobbleSpeed: number;
  alpha: number;
  gold: boolean;
}

interface Burst {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  maxLife: number;
}

interface PileState {
  clearAmount: number;
  shiftX: number;
  velocityX: number;
}

interface FestiveSnowOverlayProps {
  enabled?: boolean;
}

const PILE_WIDTH = 176;
const PILE_HEIGHT = 44;

export function FestiveSnowOverlay({ enabled = true }: FestiveSnowOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftPileRef = useRef<PileState>({ clearAmount: 0, shiftX: 0, velocityX: 0 });
  const rightPileRef = useRef<PileState>({ clearAmount: 0, shiftX: 0, velocityX: 0 });
  const burstsRef = useRef<Burst[]>([]);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth || 1280;
    let height = window.innerHeight || 720;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth || 1280;
      height = window.innerHeight || 720;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const flakeCount = prefersReduced ? 18 : Math.min(62, Math.max(28, Math.round(width / 26)));
    const flakes: Flake[] = Array.from({ length: flakeCount }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.6 + Math.random() * 2.9,
      vy: (prefersReduced ? 0.16 : 0.42) + Math.random() * (prefersReduced ? 0.18 : 0.72),
      vx: -0.22 + Math.random() * 0.44,
      wobble: Math.random() * Math.PI * 2,
      wobbleSpeed: 0.008 + Math.random() * 0.014,
      alpha: 0.42 + Math.random() * 0.44,
      gold: i % 6 === 0,
    }));

    const drawPile = (side: 'left' | 'right', pile: PileState) => {
      const pw = Math.min(PILE_WIDTH, Math.max(108, width * 0.22));
      const ph = PILE_HEIGHT * (1 - pile.clearAmount * 0.68);
      const baseY = height + 2;
      ctx.save();
      if (side === 'left') {
        const tipX = Math.max(36, pw + pile.shiftX);
        const grad = ctx.createRadialGradient(pw * 0.28, height, 6, pw * 0.36, height, pw);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(0.55, 'rgba(232, 240, 237, 0.9)');
        grad.addColorStop(1, 'rgba(20, 61, 48, 0.12)');
        ctx.beginPath();
        ctx.moveTo(0, baseY);
        ctx.lineTo(0, height - ph);
        ctx.bezierCurveTo(tipX * 0.35, height - ph * 1.18, tipX * 0.72, height - ph * 0.48, tipX, baseY);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else {
        const tipX = Math.min(width - 36, width - pw + pile.shiftX);
        const grad = ctx.createRadialGradient(width - pw * 0.28, height, 6, width - pw * 0.36, height, pw);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        grad.addColorStop(0.55, 'rgba(232, 240, 237, 0.9)');
        grad.addColorStop(1, 'rgba(20, 61, 48, 0.12)');
        ctx.beginPath();
        ctx.moveTo(width, baseY);
        ctx.lineTo(width, height - ph);
        ctx.bezierCurveTo(
          width - (width - tipX) * 0.35,
          height - ph * 1.18,
          width - (width - tipX) * 0.72,
          height - ph * 0.48,
          tipX,
          baseY,
        );
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      ctx.restore();
    };

    const tick = () => {
      ctx.clearRect(0, 0, width, height);

      for (const f of flakes) {
        f.wobble += f.wobbleSpeed;
        f.x += f.vx + Math.sin(f.wobble) * 0.28;
        f.y += f.vy;
        if (f.y > height + 10) {
          f.y = -8;
          f.x = Math.random() * width;
        }
        if (f.x < -10) f.x = width + 8;
        if (f.x > width + 10) f.x = -8;

        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        if (f.gold) {
          ctx.fillStyle = `rgba(212, 162, 42, ${f.alpha * 0.8})`;
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha})`;
        }
        ctx.shadowColor = f.gold ? 'rgba(184, 134, 11, 0.22)' : 'rgba(20, 61, 48, 0.28)';
        ctx.shadowBlur = f.r * 2.2;
        ctx.fill();
      }
      ctx.shadowBlur = 0;

      // Progressive re-accumulation & spring damping for corner snow piles
      for (const pile of [leftPileRef.current, rightPileRef.current]) {
        pile.clearAmount = Math.max(0, pile.clearAmount - 0.0022);
        pile.shiftX += pile.velocityX;
        pile.velocityX *= 0.88;
        pile.shiftX *= 0.94;
      }

      drawPile('left', leftPileRef.current);
      drawPile('right', rightPileRef.current);

      const nextBursts: Burst[] = [];
      for (const b of burstsRef.current) {
        b.x += b.vx;
        b.y += b.vy;
        b.vy += 0.12;
        b.vx *= 0.96;
        b.life += 1;
        const t = 1 - b.life / b.maxLife;
        if (t <= 0) continue;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * (0.6 + t * 0.4), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${t * 0.92})`;
        ctx.fill();
        nextBursts.push(b);
      }
      burstsRef.current = nextBursts;

      rafId = requestAnimationFrame(tick);
    };

    const spawnBurst = (x: number, y: number, dirX: number) => {
      const count = 5;
      for (let i = 0; i < count; i += 1) {
        burstsRef.current.push({
          x: x + (Math.random() - 0.5) * 14,
          y: y + (Math.random() - 0.5) * 8,
          vx: dirX * (0.28 + Math.random() * 0.42) + (Math.random() - 0.5) * 2.2,
          vy: -1.4 - Math.random() * 2.4,
          r: 1.6 + Math.random() * 2.6,
          life: 0,
          maxLife: 24 + Math.random() * 18,
        });
      }
      if (burstsRef.current.length > 90) {
        burstsRef.current.splice(0, burstsRef.current.length - 90);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const x = event.clientX;
      const y = event.clientY;
      const prev = lastPointerRef.current;
      lastPointerRef.current = { x, y };
      const dx = prev ? x - prev.x : 0;
      const speed = Math.min(28, Math.abs(dx) + Math.abs(prev ? y - prev.y : 0));
      if (y < height - 110) return;

      const pw = Math.min(PILE_WIDTH, Math.max(108, width * 0.22));
      if (x <= pw + 40) {
        const pile = leftPileRef.current;
        pile.clearAmount = Math.min(0.85, pile.clearAmount + 0.04 + speed * 0.008);
        pile.velocityX += (dx >= 0 ? 1 : -1) * Math.min(4.5, 1.2 + speed * 0.14);
        if (speed > 2) spawnBurst(x, Math.max(height - 38, y), dx || 4);
      } else if (x >= width - pw - 40) {
        const pile = rightPileRef.current;
        pile.clearAmount = Math.min(0.85, pile.clearAmount + 0.04 + speed * 0.008);
        pile.velocityX += (dx >= 0 ? 1 : -1) * Math.min(4.5, 1.2 + speed * 0.14);
        if (speed > 2) spawnBurst(x, Math.max(height - 38, y), dx || -4);
      }
    };

    const resetPointer = () => {
      lastPointerRef.current = null;
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', resetPointer, { passive: true });
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', resetPointer);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div className="festive-snow-layer" aria-hidden="true">
      <canvas ref={canvasRef} className="festive-snow-canvas" />
    </div>
  );
}
