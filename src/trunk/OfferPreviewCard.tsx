import { Eye, PackageSearch, X } from 'lucide-react';
import { priceDisplay } from './price-display';
import type { SellerCatalogueProduct } from './types';

const AVAILABILITY_LABEL: Record<string, string> = {
  en_stock: 'En stock',
  verifie: 'Vérifié',
  a_valider: 'À valider',
  bientot: 'Bientôt',
};
const availabilityLabel = (state: string): string => AVAILABILITY_LABEL[state] ?? state;

type OfferPreviewCardProps = {
  product: SellerCatalogueProduct;
  entityName?: string;
  onClose: () => void;
  onPublish?: () => void;
  onUnpublish?: () => void;
  publishDisabled?: boolean;
  busy?: boolean;
};

const POSITION_LABEL: Record<string, string> = {
  fixe: 'Lieu fixe',
  mobile: 'Mobile / ambulant',
  immaterielle: 'En ligne / immatériel',
};

const HANDOVER_LABEL: Record<string, string> = {
  retrait: 'Retrait sur place',
  livraison: 'Livraison possible',
  immateriel: 'Remise immatérielle',
};

const CONDITION_LABEL: Record<string, string> = {
  neuf: 'Neuf',
  occasion: 'Occasion',
};

const PRICE_KIND_LABEL: Record<string, string> = {
  fixe: 'Prix fixe',
  negociable: 'Prix négociable',
};

const UNIQUENESS_LABEL: Record<string, string> = {
  renouvelable: 'Renouvelable',
  piece_unique: 'Pièce unique',
};

/**
 * Live buyer-side preview of an offer (draft or published).
 * Shows the exact priceDisplay (including 100 % Don / Gratuit), characteristics,
 * occasion detail, and visual before the seller publishes to Omni.
 */
export function OfferPreviewCard({
  product,
  entityName,
  onClose,
  onPublish,
  onUnpublish,
  publishDisabled = false,
  busy = false,
}: OfferPreviewCardProps) {
  const pd = priceDisplay(product);
  const firstVisual = product.media?.[0]?.url ?? null;
  const isPublished = product.publicationState === 'published';

  const characteristics = [
    product.positionKind ? POSITION_LABEL[product.positionKind] : null,
    product.handoverKind ? HANDOVER_LABEL[product.handoverKind] : null,
    product.conditionKind ? CONDITION_LABEL[product.conditionKind] : null,
    product.priceKind ? PRICE_KIND_LABEL[product.priceKind] : null,
    product.uniquenessKind ? UNIQUENESS_LABEL[product.uniquenessKind] : null,
  ].filter((label): label is string => Boolean(label));

  return (
    <div className="offer-preview-shell" role="dialog" aria-label={`Aperçu acheteur : ${product.name}`}>
      <div className="offer-preview-head">
        <span className="offer-preview-kicker">
          <Eye size={13} /> Aperçu tel que vu sur Omni
        </span>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer l’aperçu">
          <X size={14} />
        </button>
      </div>
      <div className="offer-preview-card">
        <div className="offer-preview-media">
          {firstVisual
            ? <img src={firstVisual} alt={product.name} />
            : (
              <div className="offer-preview-placeholder" aria-hidden="true">
                <PackageSearch size={28} />
                <span>Ajoutez un visuel avant publication</span>
              </div>
            )}
          {pd.promo && (
            <span className={`promo${product.pourcentageReduction >= 15 || pd.isFree ? ' holiday' : ''} offer-preview-promo`}>
              {pd.promo}
            </span>
          )}
        </div>
        <div className="offer-preview-body">
          <div className="inline-row-between">
            <span className="tiny muted">{entityName ?? product.entityName}{product.facilityName ? ` · ${product.facilityName}` : ''}</span>
            <span className={`status ${isPublished ? 'ok' : 'warn'}`}>
              {availabilityLabel(product.availabilityState)}
            </span>
          </div>
          <h3 className="offer-preview-title">{product.name}</h3>
          <div className="price-row">
            <strong>{pd.price}</strong>
            {pd.original && <span className="old">{pd.original}</span>}
            <span className="tiny muted">/ {product.unit}</span>
          </div>
          {product.description && (
            <p className="tiny muted mt-6">{product.description}</p>
          )}
          {characteristics.length > 0 && (
            <div className="chips mt-8">
              {characteristics.map((label) => (
                <span key={label} className="chip">{label}</span>
              ))}
            </div>
          )}
          <p className="tiny muted mt-8">
            {product.uniquenessKind === 'piece_unique'
              ? (product.stockLoueOmni > 0 ? 'Pièce unique disponible' : 'Pièce retirée')
              : `${product.stockLoueOmni} unité${product.stockLoueOmni > 1 ? 's' : ''} allouée${product.stockLoueOmni > 1 ? 's' : ''} sur Omni`}
          </p>
        </div>
      </div>
      <div className="btnrow mt-8">
        {!isPublished && onPublish && (
          <button className="btn sm" type="button" disabled={busy || publishDisabled} onClick={onPublish}>
            {busy ? '…' : 'Publier sur Omni'}
          </button>
        )}
        {isPublished && onUnpublish && (
          <button className="btn ghost sm" type="button" disabled={busy} onClick={onUnpublish}>
            {busy ? '…' : 'Dépublier (brouillon)'}
          </button>
        )}
        <button className="btn ghost sm" type="button" onClick={onClose}>Fermer l’aperçu</button>
      </div>
    </div>
  );
}
