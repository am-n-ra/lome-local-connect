import { useState } from 'react';
import { Check, Clock, MapPin, Minus, Plus, QrCode, Scale, Truck, X } from 'lucide-react';
import type { PublicFacility, PublicProduct } from '../trunk/types';
import { availabilityLabel, facilityThumbnail, formatMoney, trustLabel } from './dataAdapter';

interface Props {
  facility: PublicFacility;
  products: PublicProduct[];
  loadingDetail: boolean;
  isCompared: boolean;
  onToggleCompare: () => void;
  onClose: () => void;
  onOpenEntityQr: (facility: PublicFacility) => void;
  onRequestAvailability: (input: {
    facility: PublicFacility;
    product: PublicProduct | null;
    quantity: number;
    deliveryMode: 'retrait' | 'livraison';
    note: string;
  }) => void;
}

export function EntityDetailPanel({
  facility,
  products,
  loadingDetail,
  isCompared,
  onToggleCompare,
  onClose,
  onOpenEntityQr,
  onRequestAvailability,
}: Props) {
  const [selectedProdId, setSelectedProdId] = useState<string | null>(products[0]?.id ?? null);
  const [quantity, setQuantity] = useState(1);
  const [deliveryMode, setDeliveryMode] = useState<'retrait' | 'livraison'>('retrait');
  const [note, setNote] = useState('');

  const activeProduct = products.find((p) => p.id === selectedProdId) ?? products[0] ?? null;
  const trust = trustLabel(facility.trust);
  const avail = availabilityLabel(activeProduct?.availabilityState ?? facility.availabilityState);
  const unitPrice = activeProduct?.prixReduit ?? facility.minPriceMinor;
  const origPrice = activeProduct?.prixOriginal ?? facility.minPriceOriginalMinor;
  const discount = activeProduct?.pourcentageReduction ?? facility.maxDiscountPercent ?? 0;

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-start justify-between gap-3 p-5 border-b border-[#e4e6e8]">
        <div className="min-w-0 space-y-1">
          <div className="om-meta-line text-xs">
            <span className={trust.tone === 'ok' ? 'om-status-ok' : trust.tone === 'warn' ? 'om-status-warn' : 'om-status-muted'}>
              {trust.text}
            </span>
            <span aria-hidden="true">·</span>
            <span>{facility.category}</span>
            {facility.sponsored && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#b8860b] font-semibold">Sponsorisé</span>
              </>
            )}
          </div>
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d] leading-tight">{facility.name}</h2>
          {facility.address && (
            <p className="text-xs text-[#4e565d] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{facility.address}</span>
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 rounded-full border border-[#e4e6e8] flex items-center justify-center shrink-0 hover:border-[#0b0e0d]"
          aria-label="Fermer la fiche"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        <div className="rounded-2xl overflow-hidden border border-[#e4e6e8] bg-[#f7f7f5] aspect-[16/9]">
          <img
            src={activeProduct?.media?.[0]?.url || facilityThumbnail(facility)}
            alt={activeProduct?.name || facility.name}
            className="w-full h-full object-cover block"
          />
        </div>

        {/* Actions rapides Entité */}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onOpenEntityQr(facility)} className="om-chip">
            <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
            <span>QR d’Entité</span>
          </button>
          <button type="button" onClick={onToggleCompare} className="om-chip" aria-pressed={isCompared}>
            {isCompared ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Scale className="w-3.5 h-3.5" aria-hidden="true" />}
            <span>{isCompared ? 'Dans le comparateur' : 'Comparer'}</span>
          </button>
        </div>

        {/* Liste des offres publiées */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#707880]">
              Offres {products.length > 0 ? `(${products.length})` : ''}
            </h3>
            <span className={`text-xs ${avail.tone === 'ok' ? 'om-status-ok' : avail.tone === 'warn' ? 'om-status-warn' : 'om-status-muted'}`}>
              {avail.text}
            </span>
          </div>

          {loadingDetail && (
            <p className="text-sm text-[#707880]">Chargement du catalogue…</p>
          )}

          {!loadingDetail && products.length === 0 && (
            <div className="om-card p-4 text-sm text-[#4e565d] space-y-1">
              <p className="font-semibold text-[#0b0e0d]">Fiche lieu ouverte</p>
              <p>Aucun article n’est encore listé publiquement. Vous pouvez envoyer une demande directe pour vérifier une disponibilité.</p>
            </div>
          )}

          <div className="space-y-2">
            {products.map((p) => {
              const isSel = activeProduct?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProdId(p.id)}
                  className={`w-full text-left om-card p-3.5 flex items-center justify-between gap-3 ${
                    isSel ? 'border-[#0b0e0d] bg-[#f7f7f5]' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-[#0b0e0d] truncate">{p.name}</p>
                    <p className="text-xs text-[#707880] mt-0.5">
                      {p.uniquenessKind === 'piece_unique' ? 'Pièce unique' : `Stock déclaré : ${p.stockLoueOmni} ${p.unit}`}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="om-mono text-sm font-bold text-[#0b0e0d]">{formatMoney(p.prixReduit, p.currency)}</p>
                    {p.pourcentageReduction > 0 && (
                      <p className="text-xs text-[#143d30] font-semibold">-{p.pourcentageReduction}% Omni</p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Demande de disponibilité instantanée (unitaire ou lot) */}
        <section className="om-card p-4 space-y-4 bg-[#f7f7f5]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="font-semibold text-sm text-[#0b0e0d]">Vérifier la disponibilité réelle</h3>
              <p className="text-xs text-[#4e565d] mt-0.5 flex items-center gap-1">
                <Clock className="w-3 h-3 text-[#143d30]" aria-hidden="true" />
                <span>Réponse sur la quantité exacte sous 15 min</span>
              </p>
            </div>
            {discount > 0 && (
              <span className="om-mono text-xs font-bold text-[#143d30]">-{discount}%</span>
            )}
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-[#0f1312]">
              Quantité {quantity > 1 ? '(lot)' : '(unitaire)'}
            </span>
            <div className="inline-flex items-center gap-1 bg-white border border-[#e4e6e8] rounded-full p-1">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#f3f3f0]"
                aria-label="Réduire la quantité"
              >
                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <span className="om-mono w-9 text-center text-sm font-bold">{quantity}</span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(200, q + 1))}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#f3f3f0]"
                aria-label="Augmenter la quantité"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDeliveryMode('retrait')}
              className={`om-chip justify-center ${deliveryMode === 'retrait' ? 'is-active' : ''}`}
            >
              Retrait comptoir
            </button>
            <button
              type="button"
              onClick={() => setDeliveryMode('livraison')}
              className={`om-chip justify-center ${deliveryMode === 'livraison' ? 'is-active' : ''}`}
            >
              <Truck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Livraison</span>
            </button>
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Précision utile (couleur, heure de passage…)"
            className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm"
          />

          {typeof unitPrice === 'number' && (
            <div className="flex items-baseline justify-between pt-2 border-t border-[#e4e6e8] text-sm">
              <span className="text-[#4e565d]">Estimation totale</span>
              <div className="text-right">
                {typeof origPrice === 'number' && origPrice > unitPrice && (
                  <span className="om-mono text-xs text-[#707880] line-through mr-2">
                    {formatMoney(origPrice * quantity, activeProduct?.currency ?? facility.priceCurrency)}
                  </span>
                )}
                <span className="om-mono font-bold text-[#0b0e0d]">
                  {formatMoney(unitPrice * quantity, activeProduct?.currency ?? facility.priceCurrency)}
                </span>
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() =>
              onRequestAvailability({
                facility,
                product: activeProduct,
                quantity,
                deliveryMode,
                note: note.trim(),
              })
            }
            className="om-btn om-btn-pine w-full"
          >
            Demander la disponibilité ({quantity})
          </button>
        </section>
      </div>
    </div>
  );
}
