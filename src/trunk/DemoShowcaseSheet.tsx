import { useState } from 'react';
import { Download, Film, Globe2, QrCode, TreePine, X } from 'lucide-react';
import { OmniLogo } from './OmniLogo';
import { OmniChristmasCanvas } from '../omni2027/OmniChristmasCanvas';
import type { ChristmasScenePreset } from '../omni2027/types';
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
  teaser: {
    id: 'teaser',
    tabLabel: 'Version rapide · 15 s',
    eyebrow: 'Joyeux Noël avec Omni',
    title: 'Vos achats de fêtes, sans courir partout',
    duration: '0:15',
    src: '/demo/omni-teaser-15s.mp4',
    poster: '/demo/omni-teaser-poster.jpg',
    downloadName: 'omni-noel-15s.mp4',
    summary: 'Cadeaux, repas, services : trouvez ce qui est ouvert près de vous, confirmez que c’est dispo et payez moins cher au comptoir.',
    chapters: [
      '01 · Joyeux Noël : fini les courses pour rien',
      '02 · Repérez les boutiques ouvertes autour de vous',
      '03 · Montrez votre code OMN-4821 et économisez',
    ],
  },
  full: {
    id: 'full',
    tabLabel: 'Démo de Noël · 35 s',
    eyebrow: 'Édition Fêtes',
    title: 'Tout comprendre en 35 secondes',
    duration: '0:35',
    src: '/demo/omni-demo-35s.mp4',
    poster: '/demo/omni-demo-poster.jpg',
    downloadName: 'omni-noel-35s.mp4',
    summary: 'Une seule demande à plusieurs boutiques, le oui du vendeur avant votre départ, votre chat direct et votre remise de Noël à la caisse.',
    chapters: [
      '01 · Joyeux Noël : cherchez un cadeau ou une boutique',
      '02 · Demandez à plusieurs boutiques en une seule fois',
      '03 · Chat direct et code de remise OMN-4821',
      '04 · Acheteurs et vendeurs gagnent ensemble',
      '05 · Belles fêtes de fin d’année avec Omni',
    ],
  },
};

const SCENE_PRESETS: Array<{ id: ChristmasScenePreset; label: string; icon: typeof Globe2 }> = [
  { id: 'christmas_hub', label: 'Noël 3D', icon: TreePine },
  { id: 'globe', label: 'Globe & Lomé', icon: Globe2 },
  { id: 'dual_qr', label: 'Codes QR', icon: QrCode },
];

export function DemoShowcaseSheet({
  onClose,
  initialMode = 'video',
  initialTrack = 'teaser',
}: {
  onClose: () => void;
  initialMode?: 'video' | 'three';
  initialTrack?: DemoTrackId;
}) {
  const [viewMode, setViewMode] = useState<'video' | 'three'>(initialMode);
  const [preset, setPreset] = useState<ChristmasScenePreset>('christmas_hub');
  const [trackId, setTrackId] = useState<DemoTrackId>(initialTrack);
  const track = VIDEO_TRACKS[trackId];

  return (
    <section
      className="sheet h-mid demo-sheet"
      data-sheet="demo"
      role="dialog"
      aria-modal="false"
      aria-label="Joyeux Noël avec Omni en vidéo et 3D"
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={28} />
          <div>
            <div className="eyebrow">Joyeux Noël avec Omni</div>
            <h1>Vos fêtes sans courir</h1>
          </div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer">
          <X size={15} />
        </button>
      </div>

      <div className="demo-mode-tabs" role="tablist" aria-label="Choisir la présentation">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'video'}
          className={viewMode === 'video' ? 'demo-tab on' : 'demo-tab'}
          onClick={() => setViewMode('video')}
        >
          <Film size={14} /> Vidéos de Noël
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'three'}
          className={viewMode === 'three' ? 'demo-tab on' : 'demo-tab'}
          onClick={() => setViewMode('three')}
        >
          <TreePine size={14} /> Scène 3D
        </button>
      </div>

      {viewMode === 'three' ? (
        <div className="demo-panel mt-10">
          <div className="demo-three-stage">
            <OmniChristmasCanvas preset={preset} festiveLevel="full" />
          </div>
          <div className="demo-track-pills mt-8" role="group" aria-label="Changer de scène 3D">
            {SCENE_PRESETS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={preset === item.id ? 'demo-track-btn on' : 'demo-track-btn'}
                  onClick={() => setPreset(item.id)}
                >
                  <Icon size={13} /> {item.label}
                </button>
              );
            })}
          </div>
          <p className="tiny muted mt-6">
            Omni vous souhaite un très joyeux Noël. Faites glisser l’image pour tourner le sapin, le globe et nos codes QR.
          </p>
        </div>
      ) : (
        <div className="demo-panel mt-10">
          <div className="demo-track-pills" role="group" aria-label="Choix de la vidéo">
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
                <Download size={14} /> Enregistrer la vidéo
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
