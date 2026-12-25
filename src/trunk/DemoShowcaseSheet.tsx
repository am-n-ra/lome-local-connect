import { useState } from 'react';
import { Download, Film, Globe2, X } from 'lucide-react';
import { OmniLogo } from './OmniLogo';
import { OmniThreeScene } from './OmniThreeScene';
import { trapDrawerFocus } from './ui-helpers';

type DemoTrackId = 'full' | 'teaser';

const VIDEO_TRACKS: Record<DemoTrackId, {
  id: DemoTrackId;
  tabLabel: string;
  eyebrow: string;
  title: string;
  duration: string;
  src: string;
  poster: string;
  downloadName: string;
  summary: string;
  chapters: string[];
}> = {
  full: {
    id: 'full',
    tabLabel: 'Démo complète · 35 s',
    eyebrow: 'Parcours complet',
    title: 'Omni de bout en bout (35 s)',
    duration: '0:35',
    src: '/demo/omni-demo-35s.mp4',
    poster: '/demo/omni-demo-poster.jpg',
    downloadName: 'omni-demo-35s.mp4',
    summary: 'Découverte sur le globe sur fond blanc, vérification à l’instant en quantité exacte, QR d’entité vs QR de transaction OMN-4821 et confiance vendeur 0→4.',
    chapters: [
      '01 · Globe contraste fort sur fond blanc & recherche offre / entité',
      '02 · Calibration 1 crédit groupé jusqu’à 100 entités',
      '03 · Disponibilité confirmée à l’instant & Code QR Transaction OMN-4821',
      '04 · Paliers 0→4, remises obligatoires & protection GPS boutique',
      '05 · Gouvernance terrain auditable',
    ],
  },
  teaser: {
    id: 'teaser',
    tabLabel: 'Teaser · 15 s',
    eyebrow: 'Format court',
    title: 'Découvrir Omni en 15 secondes',
    duration: '0:15',
    src: '/demo/omni-teaser-15s.mp4',
    poster: '/demo/omni-teaser-poster.jpg',
    downloadName: 'omni-teaser-15s.mp4',
    summary: 'Plongée du globe vers Lomé, disponibilité vérifiée à l’instant et avantage garanti au comptoir par QR de transaction.',
    chapters: [
      '01 · Index local vivant sur globe haute lisibilité',
      '02 · Vérification en direct pour votre quantité souhaitée',
      '03 · Validation caisse & avantage garanti Omni',
    ],
  },
};

export function DemoShowcaseSheet({ onClose }: { onClose: () => void }) {
  const [viewMode, setViewMode] = useState<'video' | 'three'>('three');
  const [trackId, setTrackId] = useState<DemoTrackId>('full');
  const track = VIDEO_TRACKS[trackId];

  return (
    <section
      className="sheet h-mid demo-sheet"
      data-sheet="demo"
      role="dialog"
      aria-modal="false"
      aria-label="Découvrir Omni en 3D et vidéo"
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={28} />
          <div>
            <div className="eyebrow">Édition Fêtes · Présentation</div>
            <h1>Scène 3D & Vidéos de démo</h1>
          </div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer">
          <X size={15} />
        </button>
      </div>

      <div className="demo-mode-tabs" role="tablist" aria-label="Format de démonstration">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'three'}
          className={viewMode === 'three' ? 'demo-tab on' : 'demo-tab'}
          onClick={() => setViewMode('three')}
        >
          <Globe2 size={14} /> Scène 3D interactive
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'video'}
          className={viewMode === 'video' ? 'demo-tab on' : 'demo-tab'}
          onClick={() => setViewMode('video')}
        >
          <Film size={14} /> Vidéos de démo
        </button>
      </div>

      {viewMode === 'three' ? (
        <div className="demo-panel mt-10">
          <OmniThreeScene />
          <p className="tiny muted mt-8">
            Faites glisser pour orbiter autour du globe haute lisibilité sur fond blanc, zoomez vers le Togo et inspectez l’Eye-Pin 3D posé sur Lomé et ses liaisons régionales.
          </p>
        </div>
      ) : (
        <div className="demo-panel mt-10">
          <div className="demo-track-pills" role="group" aria-label="Choix de la vidéo">
            {(['full', 'teaser'] as DemoTrackId[]).map((id) => (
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

          <div className="cardbox mt-9">
            <div className="inline-row-between">
              <div>
                <div className="eyebrow">{track.eyebrow}</div>
                <b>{track.title}</b>
              </div>
              <span className="status ok tabular">{track.duration}</span>
            </div>
            <p className="tiny muted mt-4">{track.summary}</p>
            <ul className="demo-chapters mt-6">
              {track.chapters.map((chapter) => (
                <li key={chapter} className="tiny">{chapter}</li>
              ))}
            </ul>
            <div className="btnrow mt-8">
              <a
                className="btn ghost sm btn-auto no-decor"
                href={track.src}
                download={track.downloadName}
              >
                <Download size={14} /> Télécharger la vidéo
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
