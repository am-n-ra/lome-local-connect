import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { placeSpotlightCard } from './spotlight-placement';

/**
 * GUIDE-1b — spotlight de première fois sur la CARTE (surface B).
 *
 * Montre les 3 repères essentiels de la carte (changement de rôle, filtres
 * Commerces / Particuliers / Ambulants, dock d’actions) sans jamais bloquer la carte.
 */

export interface SpotlightStep {
  /** `data-spot` de l'élément réel à mettre en évidence. */
  spot: string;
  title: string;
  text: string;
}

export const MAP_SPOTLIGHT_STORAGE_KEY = 'omni-map-guide-seen';

/** Les éléments core de la carte, dans l'ordre de lecture (tous présents au repos). */
export const MAP_SPOTLIGHT_STEPS: readonly SpotlightStep[] = [
  { spot: 'rolepill', title: 'Acheteur & Vendeur', text: 'Basculez entre vos deux rôles avec le même compte, sans perdre votre vue sur le globe.' },
  { spot: 'filterrail', title: 'Filtrez les offres locales', text: 'Affichez Tout, Commerces, Particuliers ou vendeurs Ambulants en un geste.' },
  { spot: 'dock', title: 'Chercher, scanner, gérer', text: 'Recherche guidée, scan QR en boutique et menu restent toujours à portée de pouce.' },
];

interface Rect { top: number; left: number; width: number; height: number }

export function MapSpotlightV13({ stage, onDone }: { stage: HTMLElement | null; onDone: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardSize, setCardSize] = useState<{ width: number; height: number }>({ width: 300, height: 148 });
  const raf = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  const measure = useCallback(() => {
    if (!stage) return;
    const step = MAP_SPOTLIGHT_STEPS[index];
    const el = stage.querySelector<HTMLElement>(`[data-spot="${step.spot}"]`);
    if (!el) { setRect(null); return; }
    const stageBox = stage.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    setRect({ top: box.top - stageBox.top, left: box.left - stageBox.left, width: box.width, height: box.height });
  }, [stage, index]);

  useLayoutEffect(() => {
    if (cardRef.current) {
      const box = cardRef.current.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        setCardSize({ width: box.width, height: box.height });
      }
    }
  }, [index, rect]);

  useLayoutEffect(() => {
    measure();
    const onResize = () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [measure]);

  const finish = useCallback(() => {
    try { localStorage.setItem(MAP_SPOTLIGHT_STORAGE_KEY, '1'); } catch { /* stockage indisponible */ }
    onDone();
  }, [onDone]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finish]);

  const step = MAP_SPOTLIGHT_STEPS[index];
  const last = index === MAP_SPOTLIGHT_STEPS.length - 1;

  const viewportWidth = stage ? stage.clientWidth || window.innerWidth : window.innerWidth;
  const viewportHeight = stage ? stage.clientHeight || window.innerHeight : window.innerHeight;

  const filterRailBottom = (() => {
    if (!stage || step.spot !== 'rolepill' || viewportWidth >= 1040) return undefined;
    const rail = stage.querySelector<HTMLElement>('[data-spot="filterrail"]');
    if (!rail) return undefined;
    const stageBox = stage.getBoundingClientRect();
    const box = rail.getBoundingClientRect();
    return box.height > 0 ? box.bottom - stageBox.top : undefined;
  })();

  const placement = rect
    ? placeSpotlightCard({
        ring: rect,
        cardWidth: cardSize.width,
        cardHeight: cardSize.height,
        viewport: { width: viewportWidth, height: viewportHeight },
        avoidBottomY: filterRailBottom,
      })
    : null;

  return (
    <div className="spotlight" role="dialog" aria-modal="false" aria-label="Guide de la carte" data-spot-step={step.spot}>
      {rect && (
        <span
          className="spotlight-ring"
          aria-hidden="true"
          style={{ top: rect.top - 5, left: rect.left - 5, width: rect.width + 10, height: rect.height + 10 }}
        />
      )}
      <div
        ref={cardRef}
        className="spotlight-card"
        data-placement={placement?.placement ?? 'below'}
        style={{ top: placement ? placement.top : 112, left: placement ? placement.left : 12 }}
      >
        <div className="spotlight-top">
          <span className="eyebrow">Guide rapide · {index + 1} / {MAP_SPOTLIGHT_STEPS.length}</span>
          <button type="button" className="spotlight-x" aria-label="Fermer le guide" onClick={finish}>
            <X size={14} />
          </button>
        </div>
        <b>{step.title}</b>
        <p className="spotlight-copy">{step.text}</p>
        <div className="spotlight-dots" aria-hidden="true">
          {MAP_SPOTLIGHT_STEPS.map((item, i) => (
            <span key={item.spot} className={i === index ? 'on' : i < index ? 'done' : ''} />
          ))}
        </div>
        <div className="spotlight-actions">
          <button className="btn ghost sm" type="button" onClick={finish}>Passer</button>
          <button className="btn sm" type="button" onClick={() => (last ? finish() : setIndex((i) => i + 1))}>{last ? 'Terminer' : 'Suivant'}</button>
        </div>
      </div>
    </div>
  );
}
