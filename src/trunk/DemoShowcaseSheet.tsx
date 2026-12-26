import { useState } from 'react';
import { Clock3, Download, Film, Globe, ShieldCheck, X } from 'lucide-react';
import { OmniLogo } from './OmniLogo';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { trapDrawerFocus } from './ui-helpers';

export type DemoTrackId = 'storyboard3d';

const MEDIA_CACHE_VER = '20261226-sb3d2';

function filmMediaFor(locale: AppLocale) {
  const en = locale === 'en';
  return {
    src: `/demo/omni-storyboard-3d-${locale}.mp4?v=${MEDIA_CACHE_VER}`,
    poster: `/demo/omni-storyboard-3d-poster.jpg?v=${MEDIA_CACHE_VER}`,
    vtt: `/demo/omni-storyboard-3d-${locale}.vtt?v=${MEDIA_CACHE_VER}`,
    downloadName: en ? 'omni-3d-film-en.mp4' : 'omni-film-3d-fr.mp4',
  };
}

export function DemoShowcaseSheet({
  onClose,
}: {
  onClose: () => void;
  initialTrack?: DemoTrackId;
}) {
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const en = locale === 'en';
  const track = filmMediaFor(locale);
  const videoUnavailable = failedSrc === track.src;

  const switchLocale = (next: AppLocale) => {
    setFailedSrc(null);
    setLocale(next);
    persistLocale(next);
  };

  return (
    <section
      className="sheet h-mid demo-sheet"
      data-sheet="demo"
      role="dialog"
      aria-modal="false"
      aria-label={en ? 'Watch the Omni 3D film' : 'Découvrir Omni en 3D'}
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={30} />
          <div>
            <div className="eyebrow">{en ? 'Official 3D Film' : 'Film 3D officiel'}</div>
            <h1>{en ? 'Omni in 3D' : 'Omni en 3D'}</h1>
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
          <span className="gold-pill-badge">{en ? 'Holiday offers' : 'Offres des fêtes'}</span>
          <span className="status ok">{en ? 'Real stock, locked price' : 'Stock réel, prix figé'}</span>
        </div>
        <p className="tiny">
          <b>
            {en
              ? 'Enjoy exclusive offers from your favorite suppliers via Omni.'
              : 'Profitez d’offres inédites chez vos fournisseurs préférés via Omni.'}
          </b>
        </p>
        <p className="tiny muted mt-4">
          {en
            ? 'No more searching across Google, TikTok, and random business pages or running into word-of-mouth barriers: see what is truly available now, at the right distance and budget.'
            : 'Plus besoin de fouiller Google, TikTok et des fiches business ni de subir la barrière du bouche-à-oreille : voyez ce qui est réellement disponible, au bon prix et à la bonne distance.'}
        </p>
      </div>

      <div className="demo-panel mt-10">
        <p className="tiny muted">
          {en
            ? 'Narrated 3D film in English with character voices, original music, and sound design.'
            : 'Film 3D narratif en français avec voix des personnages, musique originale et sound design.'}
        </p>

        <div className="demo-video-frame mt-8">
          {videoUnavailable ? (
            <div className="demo-video-fallback" role="status">
              <Film size={22} aria-hidden="true" />
              <p className="tiny muted">
                {en
                  ? 'This video could not be loaded right now. Try switching language or reopening shortly.'
                  : 'La vidéo ne peut pas se charger pour le moment. Réessayez dans un instant.'}
              </p>
            </div>
          ) : (
            <video
              key={track.src}
              className="demo-video-el"
              controls
              playsInline
              preload="metadata"
              poster={track.poster}
              src={track.src}
              onError={() => setFailedSrc(track.src)}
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
          )}
        </div>

        <div className="btnrow mt-8">
          {!videoUnavailable && (
            <a
              className="btn ghost sm btn-auto no-decor"
              href={`${track.src}&download=1`}
              download={track.downloadName}
            >
              <Download size={14} /> {en ? 'Save video (MP4)' : 'Enregistrer la vidéo (MP4)'}
            </a>
          )}
        </div>
      </div>

      <div className="cardbox mt-10">
        <div className="kv">
          <span><Globe size={13} /> {en ? 'One map for everything' : 'Une seule carte'}</span>
          <b className="tiny">{en ? 'Shops, services & online links' : 'Lieux, services et sites web'}</b>
        </div>
        <div className="kv">
          <span><Clock3 size={13} /> {en ? 'Beyond word-of-mouth' : 'Au-delà du bouche-à-oreille'}</span>
          <b className="tiny">{en ? 'Warned early if silent' : 'Alerte si un vendeur reste silencieux'}</b>
        </div>
        <div className="kv">
          <span><ShieldCheck size={13} /> {en ? 'Verified proof' : 'Preuve à chaque achat'}</span>
          <b className="tiny">{en ? 'Documents + QR handover' : 'Documents vérifiés + code QR'}</b>
        </div>
      </div>
    </section>
  );
}
