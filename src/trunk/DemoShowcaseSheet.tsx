import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';
import { trapDrawerFocus } from './ui-helpers';

type DemoTrackId = 'full' | 'teaser';

const VIDEO_TRACKS: Record<DemoTrackId, {
  id: DemoTrackId;
  tabLabel: string;
  src: string;
  poster: string;
  downloadName: string;
}> = {
  teaser: {
    id: 'teaser',
    tabLabel: '15 secondes',
    src: '/demo/omni-teaser-15s.mp4',
    poster: '/demo/omni-teaser-poster.jpg',
    downloadName: 'omni-fetes-15s.mp4',
  },
  full: {
    id: 'full',
    tabLabel: '35 secondes',
    src: '/demo/omni-demo-35s.mp4',
    poster: '/demo/omni-demo-poster.jpg',
    downloadName: 'omni-fetes-35s.mp4',
  },
};

export function DemoShowcaseSheet({
  onClose,
  initialTrack = 'teaser',
}: {
  onClose: () => void;
  initialTrack?: DemoTrackId;
}) {
  const [trackId, setTrackId] = useState<DemoTrackId>(initialTrack);
  const track = VIDEO_TRACKS[trackId];

  return (
    <section
      className="sheet h-mid demo-sheet festive-sheet"
      data-sheet="demo"
      role="dialog"
      aria-modal="false"
      aria-label="Joyeux Noël avec Omni"
      onKeyDown={trapDrawerFocus}
    >
      <SheetSnowStrip />
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <FestiveOmniLogo size={30} />
          <div>
            <div className="eyebrow">Fêtes de fin d’année</div>
            <h1>Joyeux Noël avec Omni</h1>
          </div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer">
          <X size={15} />
        </button>
      </div>

      <div className="holiday-offer-card mt-8">
        <div className="holiday-offer-head">
          <span className="holiday-offer-kicker">Offre de fin d’année</span>
          <strong className="holiday-offer-value">Remises libres</strong>
        </div>
        <p className="holiday-offer-copy">
          Chaque vendeur fixe librement sa remise (sans plafond, même jusqu’à −90 %), en retrait ou en livraison avec le code Omni.
        </p>
      </div>

      <div className="demo-panel mt-10">
        <div className="demo-track-pills" role="group" aria-label="Choisir la durée">
          {(['teaser', 'full'] as DemoTrackId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={trackId === id ? 'demo-track-btn on' : 'demo-track-btn'}
              onClick={() => setTrackId(id)}
            >
              {VIDEO_TRACKS[id].tabLabel}
            </button>
          ))}
        </div>

        <div className="demo-video-frame mt-8">
          <video
            key={track.src}
            className="demo-video-el"
            controls
            playsInline
            preload="metadata"
            poster={track.poster}
            src={track.src}
          >
            Votre navigateur ne lit pas cette vidéo directement.
          </video>
        </div>

        <div className="btnrow mt-8">
          <a
            className="btn ghost sm btn-auto no-decor"
            href={track.src}
            download={track.downloadName}
          >
            <Download size={14} /> Enregistrer la vidéo
          </a>
        </div>
      </div>
    </section>
  );
}
