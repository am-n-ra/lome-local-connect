import { lazy, Suspense, useEffect, useState } from 'react';
import { ChevronDown, Film } from 'lucide-react';
import { SantaHat, SheetSnowStrip } from './FestiveDecor';

const OmniChristmasCanvas = lazy(() =>
  import('../omni2027/OmniChristmasCanvas').then((m) => ({ default: m.OmniChristmasCanvas })),
);

type Props = {
  desktop: boolean;
  onOpenVideo: () => void;
};

export function FestiveHomeCard({ desktop, onOpenVideo }: Props) {
  const [expanded, setExpanded] = useState(desktop);

  useEffect(() => {
    setExpanded(desktop);
  }, [desktop]);

  if (!expanded) {
    return (
      <button
        type="button"
        className="festive-pill-fab"
        onClick={() => setExpanded(true)}
        aria-label="Ouvrir les offres des fêtes Omni"
      >
        <SantaHat size={18} className="festive-pin-float" />
        <span>Offres des fêtes</span>
      </button>
    );
  }

  return (
    <aside className="festive-home-card" role="complementary" aria-label="Fêtes de fin d’année avec Omni">
      <SheetSnowStrip />
      <div className="festive-home-head">
        <span className="festive-home-title">
          <SantaHat size={16} />
          <span>Fêtes de fin d’année</span>
        </span>
        <button
          type="button"
          className="festive-home-min"
          onClick={() => setExpanded(false)}
          aria-label="Réduire"
        >
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="festive-home-stage">
        <Suspense fallback={<div className="festive-home-loading" role="status">Chargement…</div>}>
          <OmniChristmasCanvas preset="christmas_hub" festiveLevel="full" />
        </Suspense>
      </div>

      <p className="festive-home-copy">
        Omni, votre regard sur les offres disponibles. Commandez près de vous et profitez des remises des fêtes.
      </p>

      <button type="button" className="btn sm festive-home-cta" onClick={onOpenVideo}>
        <Film size={13} aria-hidden="true" />
        <span>Regarder la vidéo</span>
      </button>
    </aside>
  );
}
