import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ImagePlus, PackageOpen, PackageSearch } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getSellerCatalogue, transitionSellerProduct, uploadSellerProductMedia } from './api';
import { priceDisplay } from './price-display';
import { occasionDetailMissing } from './offer-condition';
import { handoverIncoherent } from './offer-handover';
import { OMNI_DISCOUNT_MODEL } from '../domain/omni-core-rules';
import type { SellerCatalogueProduct } from './types';

type ProductCatalogueV13Props = { onClose: () => void; onStockEvent: (productId: string) => void; onEngagement?: (action: 'seller-offer') => void };

const STATE_LABEL: Record<string, string> = {
  en_stock: 'En stock', verifie: 'Vérifié', a_valider: 'À valider', bientot: 'Bientôt',
  draft: 'Brouillon', pending_validation: 'À valider', published: 'Publié', sold_out: 'Épuisé', archived: 'Archivé',
};

/**
 * E-03/E-04 + RH-02 : le refus prononcé par le serveur, traduit clairement pour le vendeur.
 */
export function publicationMessage(code: string): string {
  if (code === 'MEDIA_REQUIRED') return "Ajoutez d'abord un visuel : une image est exigée pour chaque offre.";
  if (code === 'ADVANTAGE_REQUIRED') return "Ajoutez d'abord un avantage Omni (une remise) : il est requis pour publier.";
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

export function ProductCatalogueV13({ onClose, onStockEvent, onEngagement }: ProductCatalogueV13Props) {
  const [products, setProducts] = useState<SellerCatalogueProduct[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);
  const pendingUploadId = useRef<string | null>(null);

  const load = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    const result = await getSellerCatalogue({ token });
    if (result.ok && result.data) setProducts(result.data.products);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const publish = useCallback(async (product: SellerCatalogueProduct) => {
    setBusyId(product.id);
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) return;
      const to = product.publicationState === 'published' ? 'archived' : 'published';
      const result = await transitionSellerProduct({ token, productId: product.id, to });
      if (result.ok) {
        setNotice(`${product.name} : ${to === 'published' ? 'publiée' : 'archivée'}.`);
        if (to === 'published') onEngagement?.('seller-offer');
        void load();
      } else {
        setError(`${product.name} · ${publicationMessage(result.error?.code ?? '')}`);
      }
    } finally { setBusyId(null); }
  }, [load, onEngagement]);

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

  return (
    <section className="sheet h-mid" data-sheet="products" role="region" aria-label="Produits">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Vos offres</div><h1>Catalogue & remises</h1></div>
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
      <div className="editorial-banner holiday mt-8">
        <div>
          <span className="holiday-pill-badge">Catalogue · Édition Fêtes</span>
          <h3>{OMNI_DISCOUNT_MODEL.headline}</h3>
          <p>{OMNI_DISCOUNT_MODEL.summary}</p>
        </div>
      </div>
      <div className="cat-list">
        {products.length === 0 && <p className="tiny muted">Aucun produit dans votre catalogue.</p>}
        {products.map((product) => {
          const hasVisual = (product.media?.length ?? 0) > 0;
          const hasAdvantage = product.pourcentageReduction > 0 || product.prixReduit < product.prixOriginal;
          const isDraft = product.publicationState === 'draft';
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
          const isPublished = product.publicationState === 'published';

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
                    {pd.promo && <span className={product.pourcentageReduction >= 15 ? 'promo holiday' : 'promo'}>{pd.promo}</span>}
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
                  <span>{hasVisual ? 'Changer le visuel' : 'Ajouter un visuel'}</span>
                </button>
                <button
                  className="btn ghost sm"
                  type="button"
                  onClick={() => onStockEvent(product.id)}
                >
                  <PackageOpen size={14} /> Stock
                </button>
                <button
                  className={isPublished ? 'btn ghost sm' : 'btn sm'}
                  type="button"
                  disabled={busyId === product.id || blocked}
                  onClick={() => void publish(product)}
                >
                  {busyId === product.id ? '…' : isPublished ? 'Archiver' : 'Publier'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
      <p className="cat-note">L'allocation Omni ≠ votre stock total. C'est la part que vous rendez disponible aux transactions Omni.</p>
      <p className="cat-note">Une offre ne peut être publiée qu'avec <b>1 visuel</b> et un <b>avantage Omni</b>, et la disponibilité affichée doit être vérifiable.</p>
      <div className="btnrow cat-foot-actions">
        <button className="btn ghost" type="button" disabled={products.length === 0} onClick={() => { if (products[0]) onStockEvent(products[0].id); }}><PackageOpen size={14} /> Historique stock</button>
      </div>
    </section>
  );
}
