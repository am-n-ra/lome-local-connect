import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Clock } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getSellerCatalogue, setProductAvailability } from './api';
import { computeOfferFreshness, freshnessLabel, worstFreshness } from './offer-freshness';
import { AVAILABILITY_SILENCE_WARNING_MIN, INSTANT_MANUAL_REPLY_WINDOW_MIN } from '../domain/omni-core-rules';
import { localizeApiError } from './api-errors';
import type { SellerCatalogueFacility, SellerCatalogueProduct } from './types';

/**
 * MENU-01 « Fraîcheur de la dispo » — the SELLER half of SEARCH-02/D-03.
 *
 * The buyer already SEES freshness (derived, never stored). This screen is the
 * write side: the seller re-confirms that an offer is still available, which is
 * what moves it from `a_valider` to a live availability (`en_stock`). Without
 * this, no offer can ever become transactable — measured 0/16 in the pilot.
 *
 * No new schema: `setProductAvailability` (D-04, Pro-gated) already exists and
 * writes the expiry window; the server auto-expires at the deadline
 * (`v2_expire_stale_availability`). The window is the seller's choice, defaulting
 * to the maquette's « 4 h frais ».
 */

const DEFAULT_WINDOW_HOURS = 4;
const WINDOW_OPTIONS: ReadonlyArray<readonly [number, string]> = [[4, '4 h'], [12, '12 h'], [24, '24 h']];

/** Short public badge (maquette: « Badge affiché : À confirmer »). */
export function badgeFor(product: SellerCatalogueProduct, now: number): { label: string; tone: string } {
  if (product.publicationState !== 'published') return { label: 'Hors ligne', tone: 'gray' };
  const fresh = computeOfferFreshness(product.availabilityState, product.availabilityExpiresAt, now);
  if (fresh.level === 'fresh') return { label: 'En stock', tone: 'ok' };
  if (fresh.level === 'stale') return { label: 'À confirmer', tone: 'warn' };
  return { label: 'Non confirmée', tone: 'warn' };
}

type Props = { onClose: () => void; selectedFacilityId?: string | null };

export function SellerFreshnessV13({ onClose, selectedFacilityId: initialFacilityId = null }: Props) {
  const [facilities, setFacilities] = useState<SellerCatalogueFacility[]>([]);
  const [products, setProducts] = useState<SellerCatalogueProduct[]>([]);
  const [facilityFilter, setFacilityFilter] = useState<string | null>(initialFacilityId);
  const [windowHours, setWindowHours] = useState(DEFAULT_WINDOW_HOURS);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    const result = await getSellerCatalogue({ token });
    if (result.ok && result.data) {
      setFacilities(result.data.facilities);
      setProducts(result.data.products);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // The countdown is derived from the expiry window, not from a stored timer.
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(t); }, []);

  const reconfirm = useCallback(async (product: SellerCatalogueProduct) => {
    const previousProducts = products;
    const optimisticExpiry = new Date(Date.now() + windowHours * 60 * 60 * 1000).toISOString();
    setBusyId(product.id);
    setError('');
    setNotice('');
    setProducts((curr) => curr.map((item) => (
      item.id === product.id
        ? { ...item, availabilityState: 'en_stock', availabilityExpiresAt: optimisticExpiry }
        : item
    )));
    try {
      const token = await getAuthToken();
      if (!token) {
        setProducts(previousProducts);
        setError(localizeApiError({ code: 'AUTH_REQUIRED' }));
        return;
      }
      const result = await setProductAvailability({ token, productId: product.id, to: 'en_stock', expiresInHours: windowHours });
      if (result.ok) {
        setNotice(`${product.name} : disponibilité re-confirmée (${windowHours} h).`);
        void load();
      } else {
        setProducts(previousProducts);
        setError(localizeApiError(result.error, { fr: 'Confirmation refusée. Réessayez.', en: 'Confirmation declined. Please try again.' }));
      }
    } catch {
      setProducts(previousProducts);
      setError('Confirmation interrompue. Réessayez.');
    } finally { setBusyId(null); }
  }, [load, products, windowHours]);

  const scopedProducts = facilityFilter ? products.filter((p) => p.facilityId === facilityFilter) : products;
  const published = scopedProducts.filter((p) => p.publicationState === 'published');
  const worst = published.length > 0
    ? worstFreshness(published.map((p) => ({ availabilityState: p.availabilityState, availabilityExpiresAt: p.availabilityExpiresAt })), now)
    : null;
  const needing = published.filter((p) => computeOfferFreshness(p.availabilityState, p.availabilityExpiresAt, now).level !== 'fresh');
  // The summary badge is the worst offer's badge: a screen that names a set must
  // show its weakest link, never its best case.
  const worstBadge = worst ? badgeFor(needing[0] ?? published[0]!, now) : null;

  const reconfirmAll = useCallback(async () => {
    for (const product of needing) {
      // eslint-disable-next-line no-await-in-loop
      await reconfirm(product);
    }
  }, [needing, reconfirm]);

  return (
    <section className="sheet h-mid" data-sheet="freshness" role="region" aria-label="Fraîcheur de la disponibilité">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Fraîcheur du stock</div><h1>{worst && worst.level !== 'fresh' ? 'Stock à reconfirmer' : 'Suivi de disponibilité'}</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>

      {notice && <p className="sheet-notice" role="status">{notice}</p>}
      {error && <p className="sheet-alert" role="alert">{error}</p>}

      {facilities.length > 1 && (
        <div className="chips mt-8" role="group" aria-label="Filtrer par branche">
          <button type="button" className={`chip${facilityFilter === null ? ' active' : ''}`} aria-pressed={facilityFilter === null} onClick={() => setFacilityFilter(null)}>
            <span className="dot" />Toutes
          </button>
          {facilities.map((f) => (
            <button key={f.id} type="button" className={`chip${facilityFilter === f.id ? ' active' : ''}`} aria-pressed={facilityFilter === f.id} onClick={() => setFacilityFilter(f.id)}>
              <span className="dot" />{f.name}
            </button>
          ))}
        </div>
      )}

      <div className="avail-honest-box mt-8">
        <div>
          <strong>Délai de réponse {AVAILABILITY_SILENCE_WARNING_MIN} min &amp; automatisation Pro</strong>
          <span>
            Sans réponse sous {AVAILABILITY_SILENCE_WARNING_MIN} min, Omni avertit l’acheteur que le lieu semble indisponible avant tout déplacement. Une confirmation manuelle reste fraîche {INSTANT_MANUAL_REPLY_WINDOW_MIN} min ; le plan Pro automatise la fraîcheur selon votre stock alloué et vos horaires.
          </span>
        </div>
        <span className="ai-ready-pill">Auto Pro</span>
      </div>

      <div className="cardbox mt-10">
        <div className="kv"><span>Dernière confirmation</span><b>{worst ? freshnessLabel(worst, now) : 'Aucune offre publiée'}</b></div>
        <div className="kv"><span>Seuil frais / expiré</span><b className="tabular">4 h frais · 24 h expiré</b></div>
        <div className="kv"><span>Badge affiché</span><b className={`status ${worstBadge?.tone ?? 'gray'}`}>{worstBadge?.label ?? 'N/D'}</b></div>
      </div>

      <div className="section-kicker mt-12">Fenêtre de confirmation</div>
      <div className="chips mt-6">
        {WINDOW_OPTIONS.map(([hours, label]) => (
          <span key={hours} className={`chip${windowHours === hours ? ' active' : ''}`} role="button" tabIndex={0} onClick={() => setWindowHours(hours)}><span className="dot" />{label}</span>
        ))}
      </div>

      <div className="btnrow mt-10">
        <button className="btn" type="button" disabled={busyId !== null || published.length === 0} onClick={() => void reconfirmAll()}>
          <Clock size={14} /> {needing.length > 1 ? `Reconfirmer tout (${needing.length})` : 'Reconfirmer maintenant'}
        </button>
      </div>

      <div className="section-kicker mt-12">Vos offres publiées</div>
      <div className="cat-list">
        {published.length === 0 && <p className="tiny muted">Aucune offre publiée. Publiez une offre pour déclarer sa disponibilité.</p>}
        {published.map((product) => {
          const fresh = computeOfferFreshness(product.availabilityState, product.availabilityExpiresAt, now);
          const badge = badgeFor(product, now);
          return (
            <article className="cat-item" key={product.id}>
              <div className="inline-action-row">
                <div>
                  <b>{product.name}</b>
                  <br />
                  <small className="tiny muted">{freshnessLabel(fresh, now)}</small>
                </div>
                <b className={`status ${badge.tone}`}>{badge.label}</b>
              </div>
              <div className="cat-actions">
                <button className="btn ghost sm" type="button" disabled={busyId === product.id} onClick={() => void reconfirm(product)}>
                  {busyId === product.id ? '…' : fresh.level === 'fresh' ? 'Re-confirmer' : 'Reconfirmer maintenant'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="lead mt-10">Le badge de disponibilité <b>vieillit</b> : il est mis à jour par le vendeur (ou automatiquement, entité Pro). Une disponibilité non re-confirmée repasse « À confirmer » et n’est plus proposée à l’achat.</p>
    </section>
  );
}
