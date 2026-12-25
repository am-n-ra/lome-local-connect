import { lazy, Suspense, useEffect, useState } from 'react';
import { ChevronDown, Film, Globe2, QrCode, Sparkles, TreePine } from 'lucide-react';
import type { ChristmasScenePreset } from '../omni2027/types';

const OmniChristmasCanvas = lazy(() =>
  import('../omni2027/OmniChristmasCanvas').then((m) => ({ default: m.OmniChristmasCanvas })),
);

const PRESETS: Array<{ id: ChristmasScenePreset; label: string; icon: typeof TreePine; line: string }> = [
  { id: 'christmas_hub', label: 'Noël', icon: TreePine, line: 'Faites vos achats de fêtes sans courir partout.' },
  { id: 'globe', label: 'Lomé', icon: Globe2, line: 'Repérez autour de vous ce qui est ouvert maintenant.' },
  { id: 'dual_qr', label: '2 QR', icon: QrCode, line: 'Un QR pour le lieu, un code pour toute votre commande et sa remise.' },
];

type Props = {
  desktop: boolean;
  onOpenVideo: () => void;
};

export function FestiveHomeCard({ desktop, onOpenVideo }: Props) {
  const [expanded, setExpanded] = useState(desktop);
  const [preset, setPreset] = useState<ChristmasScenePreset>('christmas_hub');

  useEffect(() => {
    setExpanded(desktop);
  }, [desktop]);

  const active = PRESETS.find((p) => p.id === preset) ?? PRESETS[0];

  if (!expanded) {
    return (
      <button
        type="button"
        className="festive-pill-fab"
        onClick={() => setExpanded(true)}
        aria-label="Ouvrir la carte de Noël 3D Omni"
      >
        <Sparkles size={14} aria-hidden="true" />
        <span>Joyeux Noël · 3D</span>
      </button>
    );
  }

  return (
    <aside className="festive-home-card" role="complementary" aria-label="Joyeux Noël avec Omni en 3D">
      <div className="festive-home-head">
        <span className="holiday-pill-badge">Joyeux Noël</span>
        <button
          type="button"
          className="festive-home-min"
          onClick={() => setExpanded(false)}
          aria-label="Réduire la carte de Noël"
        >
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="festive-home-stage">
        <Suspense fallback={<div className="festive-home-loading" role="status">Scène 3D…</div>}>
          <OmniChristmasCanvas preset={preset} festiveLevel="full" />
        </Suspense>
      </div>

      <div className="festive-home-tabs" role="group" aria-label="Choisir la vue 3D">
        {PRESETS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={`festive-home-tab${preset === item.id ? ' on' : ''}`}
              onClick={() => setPreset(item.id)}
            >
              <Icon size={12} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      <p className="festive-home-copy">{active.line}</p>

      <button type="button" className="btn sm festive-home-cta" onClick={onOpenVideo}>
        <Film size={13} aria-hidden="true" />
        <span>Voir la vidéo de Noël</span>
      </button>
    </aside>
  );
}
