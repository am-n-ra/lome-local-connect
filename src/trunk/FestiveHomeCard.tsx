import { lazy, Suspense, useEffect, useState } from 'react';
import { ChevronDown, Film } from 'lucide-react';
import { SantaHat, SheetSnowStrip } from './FestiveDecor';
import { detectInitialLocale } from './i18n';

const FestiveCubicDiorama = lazy(() =>
  import('./FestiveCubicDiorama').then((m) => ({ default: m.FestiveCubicDiorama })),
);

type Props = {
  desktop: boolean;
  onOpenVideo: () => void;
};

export function FestiveHomeCard({ desktop, onOpenVideo }: Props) {
  const [expanded, setExpanded] = useState(desktop);
  const en = detectInitialLocale() === 'en';

  useEffect(() => {
    setExpanded(desktop);
  }, [desktop]);

  if (!expanded) {
    return (
      <button
        type="button"
        className="festive-pill-fab"
        onClick={() => setExpanded(true)}
        aria-label={en ? 'Open Omni holiday offers' : 'Ouvrir les offres des fêtes Omni'}
      >
        <SantaHat size={18} className="festive-pin-float" />
        <span>{en ? 'Holiday offers' : 'Offres des fêtes'}</span>
      </button>
    );
  }

  return (
    <aside
      className="festive-home-card"
      role="complementary"
      aria-label={en ? 'Holidays with Omni' : 'Fêtes de fin d’année avec Omni'}
    >
      <SheetSnowStrip />
      <div className="festive-home-head">
        <span className="festive-home-title">
          <SantaHat size={16} />
          <span>{en ? 'Holiday offers' : 'Fêtes de fin d’année'}</span>
        </span>
        <button
          type="button"
          className="festive-home-min"
          onClick={() => setExpanded(false)}
          aria-label={en ? 'Collapse' : 'Réduire'}
        >
          <ChevronDown size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="festive-home-stage">
        <Suspense fallback={<div className="festive-home-loading" role="status">{en ? 'Loading…' : 'Chargement…'}</div>}>
          <FestiveCubicDiorama compact />
        </Suspense>
      </div>

      <p className="festive-home-copy">
        {en
          ? 'Enjoy exclusive offers from your favorite suppliers via Omni.'
          : 'Profitez d’offres inédites chez vos fournisseurs préférés via Omni.'}
      </p>

      <button type="button" className="btn sm festive-home-cta" onClick={onOpenVideo}>
        <Film size={13} aria-hidden="true" />
        <span>{en ? 'Watch the 3D film' : 'Regarder le film 3D'}</span>
      </button>
    </aside>
  );
}
