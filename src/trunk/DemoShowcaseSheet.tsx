import { useState } from 'react';
import { Clock3, Download, Globe, ShieldCheck, X } from 'lucide-react';
import { OmniLogo } from './OmniLogo';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { trapDrawerFocus } from './ui-helpers';

type DemoTrackId = 'full' | 'teaser';

type LocalizedMedia = {
  src: string;
  poster: string;
  vtt: string;
  downloadName: string;
};

const MEDIA_CACHE_VER = '20261226-cinema1';

const VIDEO_TRACKS: Record<DemoTrackId, {
  id: DemoTrackId;
  tabFr: string;
  tabEn: string;
  media: Record<AppLocale, LocalizedMedia>;
}> = {
  teaser: {
    id: 'teaser',
    tabFr: 'Mini-film 15 s',
    tabEn: '15s Mini-film',
    media: {
      fr: {
        src: `/demo/omni-teaser-15s.mp4?v=${MEDIA_CACHE_VER}`,
        poster: `/demo/omni-teaser-poster.jpg?v=${MEDIA_CACHE_VER}`,
        vtt: `/demo/omni-teaser-15s.fr.vtt?v=${MEDIA_CACHE_VER}`,
        downloadName: 'omni-mini-film-15s-fr.mp4',
      },
      en: {
        src: `/demo/omni-teaser-15s-en.mp4?v=${MEDIA_CACHE_VER}`,
        poster: `/demo/omni-teaser-poster.jpg?v=${MEDIA_CACHE_VER}`,
        vtt: `/demo/omni-teaser-15s.en.vtt?v=${MEDIA_CACHE_VER}`,
        downloadName: 'omni-mini-film-15s-en.mp4',
      },
    },
  },
  full: {
    id: 'full',
    tabFr: 'Film cinéma (63 s)',
    tabEn: 'Cinema film (63 s)',
    media: {
      fr: {
        src: `/demo/omni-cinema-film-fr.mp4?v=${MEDIA_CACHE_VER}`,
        poster: `/demo/omni-cinema-film-poster.jpg?v=${MEDIA_CACHE_VER}`,
        vtt: `/demo/omni-cinema-film-fr.vtt?v=${MEDIA_CACHE_VER}`,
        downloadName: 'omni-film-cinema-63s-fr.mp4',
      },
      en: {
        src: `/demo/omni-cinema-film-fr.mp4?v=${MEDIA_CACHE_VER}`,
        poster: `/demo/omni-cinema-film-poster.jpg?v=${MEDIA_CACHE_VER}`,
        vtt: `/demo/omni-cinema-film-fr.vtt?v=${MEDIA_CACHE_VER}`,
        downloadName: 'omni-cinema-film-63s.mp4',
      },
    },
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
  const track = VIDEO_TRACKS[trackId].media[locale];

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
            <h1>{en ? 'Discover Omni on video' : 'Découvrir Omni en vidéo'}</h1>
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
          <span className="gold-pill-badge">{en ? 'Find it right now' : 'En ligne & autour de vous'}</span>
          <span className="status ok">{en ? 'Real stock, locked price' : 'Stock réel, prix figé'}</span>
        </div>
        <p className="tiny muted">
          {en
            ? 'Stop calling ten sellers or relying on word-of-mouth. See what exists now at the right price and distance.'
            : 'Plus besoin de contacter dix vendeurs ni de se fier au bouche-à-oreille : voyez ce qui est disponible maintenant, au bon prix et à la bonne distance.'}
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
            <track
              kind="captions"
              src={track.vtt}
              srcLang={locale}
              label={en ? 'English' : 'Français'}
              default
            />
            {en ? 'Your browser cannot play this video directly.' : 'Votre navigateur ne lit pas cette vidéo directement.'}
          </video>
        </div>

        <div className="btnrow mt-8">
          <a
            className="btn ghost sm btn-auto no-decor"
            href={`${track.src}&download=1`}
            download={track.downloadName}
          >
            <Download size={14} /> {en ? 'Save video' : 'Enregistrer la vidéo'}
          </a>
        </div>
      </div>

      <div className="cardbox mt-10">
        <div className="kv">
          <span><Globe size={13} /> {en ? 'One map for everything' : 'Une seule carte'}</span>
          <b className="tiny">{en ? 'Shops, services & online links' : 'Lieux, services et sites web'}</b>
        </div>
        <div className="kv">
          <span><Clock3 size={13} /> {en ? 'Zero wasted trips' : 'Zéro déplacement inutile'}</span>
          <b className="tiny">{en ? 'Warned early if silent' : 'Alerte si un vendeur ne répond pas'}</b>
        </div>
        <div className="kv">
          <span><ShieldCheck size={13} /> {en ? 'Verified proof' : 'Preuve à chaque achat'}</span>
          <b className="tiny">{en ? 'Documents + QR handover' : 'Documents vérifiés + code QR'}</b>
        </div>
      </div>
    </section>
  );
}
