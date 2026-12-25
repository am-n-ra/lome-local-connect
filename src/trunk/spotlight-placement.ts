/**
 * GUIDE-1b — placement de la bulle du spotlight.
 *
 * Défaut mesuré (fondateur 2026-10-15) : à la 3ᵉ étape (le dock), la bulle était placée
 * SOUS l'anneau (`top = ring.bottom + 10`). Or le dock est collé au bas de l'écran : la
 * bulle tombait à `840px` sur un écran de `844px` → **4 px visibles sur 128**. « Terminer »
 * et « Passer » devenaient inaccessibles — le guide « s'arrêtait en route au dock ».
 *
 * Règle : la bulle suit l'élément réel, mais **reste toujours dans la fenêtre**. Si elle ne
 * tient pas sous l'élément, elle passe AU-DESSUS ; si elle ne tient ni dessous ni dessus
 * (élément plein écran), elle est ancrée en bas de la fenêtre. Jamais de position figée :
 * le calcul dépend de la mesure réelle (`getBoundingClientRect`), pas d'un numéro d'étape.
 */

export interface PlacementInput {
  /** Rectangle de l'anneau, en coordonnées fenêtre. */
  ring: { top: number; left: number; width: number; height: number };
  /** Largeur estimée de la bulle (px). */
  cardWidth?: number;
  /** Hauteur estimée de la bulle (px). */
  cardHeight: number;
  /** Dimensions de la fenêtre (px). */
  viewport: { width: number; height: number };
  /** Marge de sécurité au bord (px). */
  gap?: number;
  /** Marge minimale par rapport aux bords (px). */
  margin?: number;
  /** Plancher minimal (px) lorsqu'un autre bandeau fixe (ex. filtres carte) occupe la zone sous l'anneau. */
  avoidBottomY?: number;
}

export interface Placement {
  top: number;
  left: number;
  /** `below` | `above` | `anchor-bottom` — d'où vient la position (diagnostic/tests). */
  placement: 'below' | 'above' | 'anchor-bottom';
}

/**
 * Calcule la position de la bulle : sous l'anneau si possible, sinon au-dessus, sinon
 * ancrée en bas. Toujours bornée à la fenêtre (jamais hors écran, ni en X ni en Y).
 */
export function placeSpotlightCard({ ring, cardWidth = 300, cardHeight, viewport, gap = 10, margin = 12, avoidBottomY }: PlacementInput): Placement {
  const maxTop = Math.max(margin, viewport.height - cardHeight - margin);
  const rawBelowTop = ring.top + ring.height + gap;
  const belowTop = typeof avoidBottomY === 'number' ? Math.max(rawBelowTop, avoidBottomY + gap) : rawBelowTop;
  const aboveTop = ring.top - gap - cardHeight;

  let top: number;
  let placement: Placement['placement'];

  if (belowTop <= maxTop) {
    top = belowTop;
    placement = 'below';
  } else if (aboveTop >= margin) {
    top = aboveTop;
    placement = 'above';
  } else {
    top = maxTop;
    placement = 'anchor-bottom';
  }

  top = Math.min(Math.max(top, margin), maxTop);

  const effectiveWidth = Math.min(cardWidth, Math.max(180, viewport.width - margin * 2));
  const maxLeft = Math.max(margin, viewport.width - effectiveWidth - margin);
  const centeredLeft = ring.left + (ring.width - effectiveWidth) / 2;
  const left = Math.min(Math.max(centeredLeft, margin), maxLeft);

  return { top, left, placement };
}
