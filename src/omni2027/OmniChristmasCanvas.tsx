import { useEffect, useRef, useState } from 'react';
import { mountOmniChristmas3d, type Christmas3dController } from './christmas3d';
import type { ChristmasScenePreset, FestiveLevel } from './types';
import heroFallbackImg from '../assets/images/omni_christmas_hero_banner_1798232403949.jpg';

interface Props {
  preset: ChristmasScenePreset;
  festiveLevel: FestiveLevel;
  paused?: boolean;
  className?: string;
}

export function OmniChristmasCanvas({ preset, festiveLevel, paused = false, className = '' }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<Christmas3dController | null>(null);
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    try {
      const ctrl = mountOmniChristmas3d(el, {
        initialPreset: preset,
        initialFestive: festiveLevel,
        onContextLossChange: (lost) => setFallback(lost),
      });
      controllerRef.current = ctrl;
      return () => {
        ctrl.dispose();
        controllerRef.current = null;
      };
    } catch {
      setFallback(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    controllerRef.current?.setPreset(preset);
  }, [preset]);

  useEffect(() => {
    controllerRef.current?.setFestiveLevel(festiveLevel);
  }, [festiveLevel]);

  useEffect(() => {
    controllerRef.current?.setPaused(paused);
  }, [paused]);

  if (fallback) {
    return (
      <div className={`relative w-full h-full overflow-hidden bg-white ${className}`}>
        <img
          src={heroFallbackImg}
          alt="Globe obsidienne et sapin de Noël Omni 2027"
          className="w-full h-full object-cover object-center"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full bg-white select-none cursor-grab active:cursor-grabbing ${className}`}
    />
  );
}
