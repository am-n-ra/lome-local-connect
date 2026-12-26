import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Pause, Play, RotateCcw } from 'lucide-react';
import { mountOmni3dShowcase, type Omni3dController, type Omni3dPresetId } from './omni3d-scene';

const PRESETS: Array<{ id: Omni3dPresetId; label: string }> = [
  { id: 'globe', label: 'Globe' },
  { id: 'west_africa', label: 'Afrique Ouest' },
  { id: 'lome_hub', label: 'Hub Lomé' },
  { id: 'eye_pin', label: 'Eye-Pin 3D' },
];

export function OmniThreeScene({ initialPreset = 'eye_pin' }: { initialPreset?: Omni3dPresetId } = {}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<Omni3dController | null>(null);
  const [preset, setPreset] = useState<Omni3dPresetId>(initialPreset);
  const [paused, setPaused] = useState(false);
  const [dockOpen, setDockOpen] = useState(true);
  const [contextLost, setContextLost] = useState(false);
  const [initFailed, setInitFailed] = useState(false);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let ctrl: Omni3dController | null = null;
    try {
      ctrl = mountOmni3dShowcase(el, {
        initialPreset,
        onContextLossChange: (lost) => setContextLost(lost),
      });
      controllerRef.current = ctrl;
      setInitFailed(false);
    } catch {
      setInitFailed(true);
    }
    return () => {
      ctrl?.dispose();
      controllerRef.current = null;
    };
  }, [initialPreset]);

  const choosePreset = (id: Omni3dPresetId) => {
    setPreset(id);
    controllerRef.current?.setPreset(id);
  };

  const togglePaused = () => {
    setPaused((cur) => {
      const next = !cur;
      controllerRef.current?.setPaused(next);
      return next;
    });
  };

  const resetCamera = () => {
    setPreset(initialPreset);
    controllerRef.current?.setPreset(initialPreset);
  };

  return (
    <div className="omni3d-viewport" role="region" aria-label="Scène 3D interactive Omni">
      <div ref={mountRef} className="omni3d-canvas-host" />
      <div className="omni3d-hud-top">
        <span className="omni3d-badge">Omni 3D</span>
        <button
          type="button"
          className="omni3d-dock-toggle"
          aria-expanded={dockOpen}
          aria-label={dockOpen ? 'Masquer les contrôles 3D' : 'Afficher les contrôles 3D'}
          onClick={() => setDockOpen((v) => !v)}
        >
          {dockOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
          <span>{dockOpen ? 'Masquer' : 'Contrôles'}</span>
        </button>
      </div>
      {(contextLost || initFailed) && (
        <div className="omni3d-lost" role="status">
          {initFailed
            ? 'Vue 3D simplifiée sur cet appareil.'
            : 'Contexte graphique interrompu : rétablissement automatique en cours.'}
        </div>
      )}
      {dockOpen && (
        <div className="omni3d-dock" role="toolbar" aria-label="Angles de caméra 3D">
          <div className="omni3d-presets">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className={preset === p.id ? 'omni3d-preset on' : 'omni3d-preset'}
                aria-pressed={preset === p.id}
                onClick={() => choosePreset(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="omni3d-actions">
            <button
              type="button"
              className="omni3d-iconbtn"
              aria-label={paused ? 'Reprendre la rotation' : 'Mettre en pause'}
              onClick={togglePaused}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </button>
            <button
              type="button"
              className="omni3d-iconbtn"
              aria-label="Recentrer la vue 3D"
              onClick={resetCamera}
            >
              <RotateCcw size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
