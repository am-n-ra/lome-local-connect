import { useState } from 'react';
import { Clock3, Download, Globe, ShieldCheck, X } from 'lucide-react';
import { OmniLogo } from './OmniLogo';
import { AVAILABILITY_SILENCE_WARNING_MIN, DUAL_INDEX_DEFINITION } from '../domain/omni-core-rules';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { trapDrawerFocus } from './ui-helpers';

type DemoTrackId = 'full' | 'teaser';

const VIDEO_TRACKS: Record<DemoTrackId, {
  id: DemoTrackId;
  tabFr: string;
  tabEn: string;
  src: string;
  poster: string;
  downloadName: string;
}> = {
  teaser: {
    id: 'teaser',
    tabFr: 'Aperçu 15 s',
    tabEn: '15s Teaser',
    src: '/demo/omni-teaser-15s.mp4',
    poster: '/demo/omni-teaser-poster.jpg',
    downloadName: 'omni-apercu-15s.mp4',
  },
  full: {
    id: 'full',
    tabFr: 'Film 35 s',
    tabEn: '35s Walkthrough',
    src: '/demo/omni-demo-35s.mp4',
    poster: '/demo/omni-demo-poster.jpg',
    downloadName: 'omni-demo-35s.mp4',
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
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const en = locale === 'en';
  const track = VIDEO_TRACKS[trackId];

  const switchLocale = (next: AppLocale) => {
    setLocale(next);
    persistLocale(next);
  };

  return (
    <section
      className="sheet h-mid demo-sheet"
      data-sheet="demo"
      role="dialog"
      aria-modal="false"
      aria-label={en ? 'Discover Omni on video' : 'Découvrir Omni en vidéo'}
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={30} />
          <div>
            <div className="eyebrow">{en ? 'Live Product Tour' : 'Découverte guidée'}</div>
            <h1>{en ? 'Omni in 35 seconds' : 'Découvrir Omni en vidéo'}</h1>
          </div>
        </div>
        <div className="inline-row-gap">
          <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
            <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
            <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
          </div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label={en ? 'Close' : 'Fermer'}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="editorial-banner mt-8">
        <div className="editorial-banner-head">
          <span className="gold-pill-badge">{en ? 'Digital & Local Supply' : 'Index réel · En ligne & autour de vous'}</span>
          <span className="status ok">{en ? '1% to 100% off' : 'Remise 1 % à 100 %'}</span>
        </div>
        <p className="tiny muted">
          {en ? DUAL_INDEX_DEFINITION.en.summary : DUAL_INDEX_DEFINITION.fr.summary}
        </p>
      </div>

      <div className="demo-panel mt-10">
        <div className="demo-track-pills" role="group" aria-label={en ? 'Choose video' : 'Choisir la durée'}>
          {(['teaser', 'full'] as DemoTrackId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={trackId === id ? 'demo-track-btn on' : 'demo-track-btn'}
              onClick={() => setTrackId(id)}
            >
              {en ? VIDEO_TRACKS[id].tabEn : VIDEO_TRACKS[id].tabFr}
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
            {en ? 'Your browser cannot play this video directly.' : 'Votre navigateur ne lit pas cette vidéo directement.'}
          </video>
        </div>

        <div className="btnrow mt-8">
          <a
            className="btn ghost sm btn-auto no-decor"
            href={track.src}
            download={track.downloadName}
          >
            <Download size={14} /> {en ? 'Save video' : 'Enregistrer la vidéo'}
          </a>
        </div>
      </div>

      <div className="cardbox mt-10">
        <div className="kv">
          <span><Globe size={13} /> {en ? 'Unified search' : 'Recherche unifiée'}</span>
          <b className="tiny">{en ? 'Shops, services & online links' : 'Lieux, services et sites web'}</b>
        </div>
        <div className="kv">
          <span><Clock3 size={13} /> {en ? `${AVAILABILITY_SILENCE_WARNING_MIN}-min honesty guard` : `Règle des ${AVAILABILITY_SILENCE_WARNING_MIN} min`}</span>
          <b className="tiny">{en ? 'Alert if silent' : 'Alerte avant déplacement'}</b>
        </div>
        <div className="kv">
          <span><ShieldCheck size={13} /> {en ? 'Verified supply' : 'Fournisseurs vérifiés'}</span>
          <b className="tiny">{en ? 'Documents + QR proof' : 'Justificatifs + code QR'}</b>
        </div>
      </div>
    </section>
  );
}
