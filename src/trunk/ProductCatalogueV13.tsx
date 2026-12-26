import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Eye, EyeOff, ImagePlus, PackageOpen, PackageSearch, Pencil } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getSellerCatalogue, transitionSellerProduct, updateSellerProductDraft, uploadSellerProductMedia } from './api';
import { priceDisplay } from './price-display';
import { occasionDetailMissing } from './offer-condition';
import { handoverIncoherent } from './offer-handover';
import { isSinglePiece } from './offer-uniqueness';
import { OMNI_DISCOUNT_MODEL_SELLER } from '../domain/omni-core-rules';
import { localizeApiError } from './api-errors';
import { OfferPreviewCard } from './OfferPreviewCard';
import type {
  OfferConditionKind,
  OfferHandoverKind,
  OfferPositionKind,
  OfferPriceKind,
  OfferUniquenessKind,
  SellerCatalogueFacility,
  SellerCatalogueProduct,
} from './types';

type ProductCatalogueV13Props = {
  onClose: () => void;
  onStockEvent: (productId: string) => void;
  onEngagement?: (action: 'seller-offer') => void;
  selectedFacilityId?: string | null;
};

type OfferEditDraft = {
  name: string;
  description: string;
  unit: string;
  price: string;
  discount: string;
  qty: string;
  positionKind: OfferPositionKind;
  uniquenessKind: OfferUniquenessKind;
  handoverKind: OfferHandoverKind;
  priceKind: OfferPriceKind;
  conditionKind: OfferConditionKind;
};

const STATE_LABEL: Record<string, string> = {
  en_stock: 'En stock', verifie: 'Vérifié', a_valider: 'À valider', bientot: 'Bientôt',
  draft: 'Brouillon', pending_validation: 'À valider', published: 'Publié', sold_out: 'Épuisé', archived: 'Archivé',
};

/**
 * E-03/E-04 + RH-02 : le refus prononcé par le serveur, traduit clairement pour le vendeur.
 */
export function publicationMessage(code: string): string {
  if (code === 'MEDIA_REQUIRED') return "Ajoutez d'abord un visuel : une image est exigée pour chaque offre.";
  if (code === 'ADVANTAGE_REQUIRED') return "Ajoutez d'abord un avantage Omni (dès 1 %, jusqu'au don gratuit) : il est requis pour publier.";
  if (code === 'UNIQUENESS_REQUIRED') return "Dites si l'offre est renouvelable ou une pièce unique : une offre muette ne se publie pas.";
  if (code === 'HANDOVER_REQUIRED') return 'Précisez le mode de remise (retrait, livraison ou immatériel).';
  if (code === 'PRICE_KIND_REQUIRED') return 'Précisez si le prix est fixe ou à négocier.';
  if (code === 'CONDITION_REQUIRED') return "Précisez si l'offre est neuve ou d'occasion.";
  if (code === 'OCCASION_DETAIL_REQUIRED') return "Décrivez l'état de cette occasion (10 caractères minimum) : on ne vend pas de l'occasion sans dire son état.";
  if (code === 'HANDOVER_INCOHERENT') return "On ne retire pas sur place ce qui n'a pas de lieu : une offre immatérielle ne se retire pas au comptoir.";
  if (code === 'UNIQUENESS_INCOHERENT_STOCK') return "Une pièce unique est une présence : elle se déclare présente (1) ou retirée (0), jamais en plusieurs exemplaires.";
  if (code === 'FORBIDDEN_OR_LIMIT_REACHED') return "Publication refusée : plafond d'offres gratuites atteint, ou offre non modifiable.";
  return 'La publication a été refusée.';
}

function editDraftFromProduct(product: SellerCatalogueProduct): OfferEditDraft {
  return {
    name: product.name,
    description: product.description ?? '',
    unit: product.unit || 'unit',
    price: String(product.prixOriginal / 100),
    discount: String(product.pourcentageReduction > 0 ? product.pourcentageReduction : 10),
    qty: String(product.stockLoueOmni),
    positionKind: product.positionKind ?? 'fixe',
    uniquenessKind: product.uniquenessKind ?? 'renouvelable',
    handoverKind: product.handoverKind ?? (product.positionKind === 'immaterielle' ? 'immateriel' : 'retrait'),
    priceKind: product.priceKind ?? 'fixe',
    conditionKind: product.conditionKind ?? 'neuf',
  };
}

export function ProductCatalogueV13({ onClose, onStockEvent, onEngagement, selectedFacilityId: initialFacilityId = null }: ProductCatalogueV13Props) {
  const [facilities, setFacilities] = useState<SellerCatalogueFacility[]>([]);
  const [products, setProducts] = useState<SellerCatalogueProduct[]>([]);
  const [facilityFilter, setFacilityFilter] = useState<string | null>(initialFacilityId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<OfferEditDraft | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);
  const pendingUploadId = useRef<string | null>(null);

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

  const transition = useCallback(async (product: SellerCatalogueProduct, to: 'published' | 'draft' | 'archived') => {
    const previousProducts = products;
    setBusyId(product.id);
    setError('');
    setNotice('');
    // Optimistic state update for instant feedback, rolled back if server refuses.
    setProducts((curr) => curr.map((item) => (item.id === product.id ? { ...item, publicationState: to } : item)));
    try {
      const token = await getAuthToken();
      if (!token) {
        setProducts(previousProducts);
        setError(localizeApiError({ code: 'AUTH_REQUIRED' }));
        return;
      }
      const result = await transitionSellerProduct({ token, productId: product.id, to });
      if (result.ok) {
        const label = to === 'published' ? 'publiée' : to === 'draft' ? 'dépubliée (brouillon)' : 'archivée';
        setNotice(`${product.name} : ${label}.`);
        if (to === 'published') onEngagement?.('seller-offer');
        void load();
      } else {
        setProducts(previousProducts);
        setError(`${product.name} · ${publicationMessage(result.error?.code ?? '')}`);
      }
    } catch {
      setProducts(previousProducts);
      setError(`${product.name} · ${localizeApiError({ code: 'INTERNAL_RECOVERABLE' })}`);
    } finally { setBusyId(null); }
  }, [load, onEngagement, products]);

  const startEdit = useCallback((product: SellerCatalogueProduct) => {
    setError('');
    setNotice('');
    setPreviewId(null);
    setEditingId(product.id);
    setEditDraft(editDraftFromProduct(product));
  }, []);

  const saveEdit = useCallback(async (product: SellerCatalogueProduct) => {
    if (!editDraft) return;
    const priceMinor = Math.round(Number(editDraft.price) * 100);
    const pct = Math.round(Number(editDraft.discount));
    const qty = Math.round(Number(editDraft.qty));
    const desc = editDraft.description.trim();
    if (!editDraft.name.trim()) { setError("Le nom de l'offre est requis."); return; }
    if (!Number.isInteger(priceMinor) || priceMinor <= 0) { setError('Prix de référence invalide.'); return; }
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) { setError('La remise doit être entre 1 et 100 % (100 % = Don gratuit).'); return; }
    if (isSinglePiece(editDraft.uniquenessKind) && qty !== 0 && qty !== 1) { setError('Une pièce unique est présente (1) ou retirée (0).'); return; }
    if (!Number.isInteger(qty) || qty < 0) { setError('Quantité invalide.'); return; }
    if (occasionDetailMissing(editDraft.conditionKind, desc)) { setError("Précisez l'état de l'occasion (10 caractères minimum)."); return; }
    if (handoverIncoherent(editDraft.positionKind, editDraft.handoverKind)) { setError("Une offre immatérielle ne peut pas être retirée sur place."); return; }
    setBusyId(product.id);
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await updateSellerProductDraft({
        token,
        productId: product.id,
        name: editDraft.name.trim(),
        description: desc || null,
        unit: editDraft.unit.trim() || 'unit',
        prixOriginal: priceMinor,
        currency: product.currency,
        pourcentageReduction: pct,
        stockLoueOmni: qty,
        positionKind: editDraft.positionKind,
        uniquenessKind: editDraft.uniquenessKind,
        handoverKind: editDraft.handoverKind,
        priceKind: editDraft.priceKind,
        conditionKind: editDraft.conditionKind,
      });
      if (result.ok) {
        setNotice(`${editDraft.name.trim()} : modifications enregistrées.`);
        setEditingId(null);
        setEditDraft(null);
        void load();
      } else {
        setError(publicationMessage(result.error?.code ?? '') || result.error?.message || 'Modifications non enregistrées.');
      }
    } finally { setBusyId(null); }
  }, [editDraft, load]);

  const pickVisual = useCallback((productId: string) => {
    pendingUploadId.current = productId;
    setError('');
    fileInput.current?.click();
  }, []);

  const onFileChosen = useCallback(async (file: File | null) => {
    const productId = pendingUploadId.current;
    pendingUploadId.current = null;
    if (!file || !productId) return;
    setUploadingId(productId);
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await uploadSellerProductMedia({ token, productId, file });
      if (result.ok) { setNotice("Visuel ajouté à l'offre."); void load(); }
      else setError(`Visuel refusé : ${result.error?.message ?? 'réessayez.'}`);
    } catch {
      setError('Envoi du visuel interrompu. Réessayez.');
    } finally { setUploadingId(null); }
  }, [load]);

  const scopedProducts = facilityFilter ? products.filter((p) => p.facilityId === facilityFilter) : products;

  return (
    <section className="sheet h-mid" data-sheet="products" role="region" aria-label="Produits">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Vos offres</div><h1>Catalogue &amp; remises</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="cat-file-input"
        onChange={(e) => { void onFileChosen(e.target.files?.[0] ?? null); e.target.value = ''; }}
      />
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

      <div className="editorial-banner holiday mt-8">
        <div>
          <span className="holiday-pill-badge">Brouillon · Aperçu · Publication libre</span>
          <h3>{OMNI_DISCOUNT_MODEL_SELLER.headline}</h3>
          <p>{OMNI_DISCOUNT_MODEL_SELLER.summary}</p>
        </div>
      </div>
      <div className="cat-list">
        {scopedProducts.length === 0 && <p className="tiny muted">Aucune offre dans ce périmètre.</p>}
        {scopedProducts.map((product) => {
          const hasVisual = (product.media?.length ?? 0) > 0;
          const hasAdvantage = product.pourcentageReduction > 0 || product.prixReduit < product.prixOriginal;
          const isDraft = product.publicationState === 'draft';
          const isPublished = product.publicationState === 'published';
          const isArchived = product.publicationState === 'archived';
          const missingOccasionDetail = occasionDetailMissing(product.conditionKind, product.description);
          const incoherentHandover = handoverIncoherent(product.positionKind, product.handoverKind);
          const blocked = isDraft && (!hasVisual || !hasAdvantage || missingOccasionDetail || incoherentHandover);
          const pd = priceDisplay(product);
          const checklistItems = [
            !hasVisual ? '1 image requise' : null,
            !hasAdvantage ? 'Avantage Omni requis' : null,
            missingOccasionDetail ? 'État de l’occasion à décrire' : null,
            incoherentHandover ? 'Retrait impossible sur une offre immatérielle' : null,
          ].filter((item): item is string => Boolean(item));
          const isEditing = editingId === product.id && editDraft !== null;
          const isPreviewing = previewId === product.id;

          return (
            <article className="cat-item" key={product.id}>
              <div className="cat-top">
                {hasVisual
                  ? <img className="cat-thumb" src={product.media[0]!.url} alt="" />
                  : <span className="cat-thumb" aria-hidden="true"><PackageSearch size={18} /></span>}
                <div className="cat-body">
                  <b>{product.name}</b>
                  <div className="cat-meta">
                    <span className={`status ${isPublished ? 'ok' : isDraft ? 'warn' : 'gray'}`}>
                      {STATE_LABEL[product.publicationState] ?? product.publicationState}
                    </span>
                    <span className="tabular">Allocation Omni : {product.stockLoueOmni}</span>
                  </div>
                  <div className="cat-price price-row">
                    <span>{pd.price}</span>
                    {pd.original && <span className="old">{pd.original}</span>}
                    {pd.promo && <span className={product.pourcentageReduction >= 15 || pd.isFree ? 'promo holiday' : 'promo'}>{pd.promo}</span>}
                  </div>
                </div>
              </div>
              {blocked && checklistItems.length > 0 && (
                <p className="cat-checklist">{checklistItems.join(' · ')}</p>
              )}
              <div className="cat-actions">
                <button
                  className="btn ghost sm"
                  type="button"
                  disabled={uploadingId === product.id}
                  onClick={() => pickVisual(product.id)}
                >
                  {uploadingId === product.id ? '…' : <ImagePlus size={14} />}
                  <span>{hasVisual ? 'Visuel' : 'Ajouter photo'}</span>
                </button>
                <button
                  className="btn ghost sm"
                  type="button"
                  onClick={() => { setEditingId(null); setEditDraft(null); setPreviewId(isPreviewing ? null : product.id); }}
                >
                  <Eye size={14} /> Aperçu
                </button>
                {!isArchived && (
                  <button
                    className="btn ghost sm"
                    type="button"
                    onClick={() => (isEditing ? (setEditingId(null), setEditDraft(null)) : startEdit(product))}
                  >
                    <Pencil size={14} /> Éditer
                  </button>
                )}
                <button
                  className="btn ghost sm"
                  type="button"
                  onClick={() => onStockEvent(product.id)}
                >
                  <PackageOpen size={14} /> Stock
                </button>
                {isDraft && (
                  <button
                    className="btn sm"
                    type="button"
                    disabled={busyId === product.id || blocked}
                    onClick={() => void transition(product, 'published')}
                  >
                    {busyId === product.id ? '…' : 'Publier'}
                  </button>
                )}
                {isPublished && (
                  <>
                    <button
                      className="btn ghost sm"
                      type="button"
                      disabled={busyId === product.id}
                      onClick={() => void transition(product, 'draft')}
                    >
                      <EyeOff size={14} /> {busyId === product.id ? '…' : 'Dépublier'}
                    </button>
                    <button
                      className="btn ghost sm"
                      type="button"
                      disabled={busyId === product.id}
                      onClick={() => void transition(product, 'archived')}
                    >
                      Archiver
                    </button>
                  </>
                )}
              </div>

              {isPreviewing && (
                <div className="mt-8">
                  <OfferPreviewCard
                    product={product}
                    entityName={product.entityName}
                    onClose={() => setPreviewId(null)}
                    onPublish={isDraft ? () => void transition(product, 'published') : undefined}
                    onUnpublish={isPublished ? () => void transition(product, 'draft') : undefined}
                    publishDisabled={blocked}
                    busy={busyId === product.id}
                  />
                </div>
              )}

              {isEditing && editDraft && (() => {
                const editUnique = isSinglePiece(editDraft.uniquenessKind);
                const editIsFree = Math.round(Number(editDraft.discount)) === 100;
                return (
                  <div className="form-stack mt-9">
                    <div className="form-field">
                      <label className="tiny muted">Nom</label>
                      <input className="input input-full" type="text" maxLength={180} value={editDraft.name} onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })} />
                    </div>
                    <div className="seller-form-grid-3">
                      <div className="form-field">
                        <label className="tiny muted">Prix réf. (F)</label>
                        <input className="input input-full tabular" type="number" inputMode="numeric" value={editDraft.price} onChange={(e) => setEditDraft({ ...editDraft, price: e.target.value })} />
                      </div>
                      <div className="form-field">
                        <label className="tiny muted">Remise (%)</label>
                        <input className="input input-full tabular" type="number" inputMode="numeric" min={1} max={100} value={editDraft.discount} onChange={(e) => setEditDraft({ ...editDraft, discount: e.target.value })} />
                      </div>
                      <div className="form-field">
                        <label className="tiny muted">{editUnique ? 'Présence' : 'Stock'}</label>
                        {editUnique ? (
                          <div className="seg-buttons-tight">
                            {([['1', 'Oui'], ['0', 'Non']] as const).map(([val, label]) => (
                              <button key={val} type="button" className={editDraft.qty === val ? 'btn sm' : 'btn ghost sm'} onClick={() => setEditDraft({ ...editDraft, qty: val })}>{label}</button>
                            ))}
                          </div>
                        ) : (
                          <input className="input input-full tabular" type="number" inputMode="numeric" min={0} value={editDraft.qty} onChange={(e) => setEditDraft({ ...editDraft, qty: e.target.value })} />
                        )}
                      </div>
                    </div>
                    <div className="inline-row-between">
                      <button
                        type="button"
                        className={`chip${editIsFree ? ' active' : ''}`}
                        aria-pressed={editIsFree}
                        onClick={() => setEditDraft({ ...editDraft, discount: editIsFree ? '10' : '100' })}
                      >
                        <span className="dot" />Don / Gratuit (100 %)
                      </button>
                      <input className="input" type="text" maxLength={40} value={editDraft.unit} onChange={(e) => setEditDraft({ ...editDraft, unit: e.target.value })} placeholder="Unité" aria-label="Unité" />
                    </div>
                    <div className="form-field">
                      <label className="tiny muted">Position</label>
                      <div className="seg-buttons-tight">
                        {(['fixe', 'mobile', 'immaterielle'] as OfferPositionKind[]).map((k) => (
                          <button
                            key={k}
                            type="button"
                            className={editDraft.positionKind === k ? 'btn sm' : 'btn ghost sm'}
                            onClick={() => setEditDraft({
                              ...editDraft,
                              positionKind: k,
                              handoverKind: k === 'immaterielle' && editDraft.handoverKind === 'retrait'
                                ? 'immateriel'
                                : k !== 'immaterielle' && editDraft.handoverKind === 'immateriel'
                                  ? 'retrait'
                                  : editDraft.handoverKind,
                            })}
                          >{k === 'fixe' ? 'Fixe' : k === 'mobile' ? 'Mobile' : 'Immatérielle'}</button>
                        ))}
                      </div>
                    </div>
                    <div className="seller-form-grid-2">
                      <div className="form-field">
                        <label className="tiny muted">Unicité</label>
                        <div className="seg-buttons-tight">
                          {(['renouvelable', 'piece_unique'] as OfferUniquenessKind[]).map((k) => (
                            <button
                              key={k}
                              type="button"
                              className={editDraft.uniquenessKind === k ? 'btn sm' : 'btn ghost sm'}
                              onClick={() => setEditDraft({
                                ...editDraft,
                                uniquenessKind: k,
                                qty: k === 'piece_unique' && editDraft.qty !== '0' && editDraft.qty !== '1' ? '1' : editDraft.qty,
                              })}
                            >{k === 'renouvelable' ? 'Renouv.' : 'Unique'}</button>
                          ))}
                        </div>
                      </div>
                      <div className="form-field">
                        <label className="tiny muted">Remise</label>
                        <div className="seg-buttons-tight">
                          {(['retrait', 'livraison', 'immateriel'] as OfferHandoverKind[]).map((k) => (
                            <button key={k} type="button" className={editDraft.handoverKind === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setEditDraft({ ...editDraft, handoverKind: k })}>
                              {k === 'retrait' ? 'Retrait' : k === 'livraison' ? 'Livraison' : 'Immat.'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="seller-form-grid-2">
                      <div className="form-field">
                        <label className="tiny muted">État</label>
                        <div className="seg-buttons-tight">
                          {(['neuf', 'occasion'] as OfferConditionKind[]).map((k) => (
                            <button key={k} type="button" className={editDraft.conditionKind === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setEditDraft({ ...editDraft, conditionKind: k })}>
                              {k === 'neuf' ? 'Neuf' : 'Occasion'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="form-field">
                        <label className="tiny muted">Prix</label>
                        <div className="seg-buttons-tight">
                          {(['fixe', 'negociable'] as OfferPriceKind[]).map((k) => (
                            <button key={k} type="button" className={editDraft.priceKind === k ? 'btn sm' : 'btn ghost sm'} onClick={() => setEditDraft({ ...editDraft, priceKind: k })}>
                              {k === 'fixe' ? 'Fixe' : 'Négociable'}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div className="form-field">
                      <label className="tiny muted">Description{editDraft.conditionKind === 'occasion' ? ' (10 car. min.)' : ''}</label>
                      <textarea className="input input-full" rows={2} maxLength={600} value={editDraft.description} onChange={(e) => setEditDraft({ ...editDraft, description: e.target.value })} />
                    </div>
                    <div className="btnrow">
                      <button className="btn sm" type="button" disabled={busyId === product.id} onClick={() => void saveEdit(product)}>
                        {busyId === product.id ? 'Enregistrement…' : 'Enregistrer'}
                      </button>
                      <button className="btn ghost sm" type="button" disabled={busyId === product.id} onClick={() => { setEditingId(null); setEditDraft(null); }}>Annuler</button>
                    </div>
                  </div>
                );
              })()}
            </article>
          );
        })}
      </div>
      <p className="cat-note">L'allocation Omni ≠ votre stock total. C'est la part que vous rendez disponible aux transactions Omni.</p>
      <p className="cat-note">Une offre se prépare en <b>brouillon</b>, se vérifie via l'<b>aperçu acheteur</b>, puis se publie ou se dépublie à volonté (<b>1 visuel</b> et <b>remise dès 1 %, ou Don gratuit 100 %</b>).</p>
      <div className="btnrow cat-foot-actions">
        <button className="btn ghost" type="button" disabled={scopedProducts.length === 0} onClick={() => { if (scopedProducts[0]) onStockEvent(scopedProducts[0].id); }}><PackageOpen size={14} /> Historique stock</button>
      </div>
    </section>
  );
}
