import { useState } from 'react';
import { Check, Clock, Plus, QrCode, Sparkles, Store, X } from 'lucide-react';
import type { LocalAvailabilityRequest, LocalSellerOffer } from './types';
import { formatMoney, formatRemainingMinutes } from './dataAdapter';

interface Props {
  requests: LocalAvailabilityRequest[];
  offers: LocalSellerOffer[];
  onRespondRequest: (id: string, status: 'available' | 'partial' | 'unavailable', qty?: number) => void;
  onAddOffer: (offer: LocalSellerOffer) => void;
  onToggleOfferSource: (id: string) => void;
  onOpenEntityQr: () => void;
}

export function SellerConsole({
  requests,
  offers,
  onRespondRequest,
  onAddOffer,
  onToggleOfferSource,
  onOpenEntityQr,
}: Props) {
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('2500');
  const [discount, setDiscount] = useState('10');
  const [stock, setStock] = useState('10');
  const [uniqueness, setUniqueness] = useState<'renouvelable' | 'piece_unique'>('renouvelable');
  const [profileKind, setProfileKind] = useState<'boutique' | 'particulier' | 'ambulant'>('boutique');

  const pending = requests.filter((r) => r.status === 'pending');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = name.trim();
    if (!cleaned) return;
    const origMinor = Math.max(10000, Math.round(Number(price) * 100) || 200000);
    const pct = Math.min(30, Math.max(1, Number(discount) || 5));
    onAddOffer({
      id: `so-${Date.now()}`,
      name: cleaned,
      category: profileKind === 'particulier' ? 'Occasion & Pièce unique' : 'Commerce local',
      unit: uniqueness === 'piece_unique' ? 'pièce' : 'unité',
      originalPriceMinor: origMinor,
      discountPercent: pct,
      stockAllocated: uniqueness === 'piece_unique' ? 1 : Math.max(1, Number(stock) || 5),
      uniqueness,
      availabilitySource: 'manual_15min',
      active: true,
      lastCheckedAt: new Date().toISOString(),
    });
    setName('');
    setShowNew(false);
  };

  return (
    <div className="p-5 sm:p-6 space-y-8 max-w-5xl mx-auto w-full">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#e4e6e8] pb-5">
        <div className="space-y-1">
          <p className="om-kicker">Espace Vendeur 2027</p>
          <h1 className="om-display text-3xl font-semibold text-[#0b0e0d]">Vos demandes et votre catalogue.</h1>
          <div className="om-meta-line text-xs">
            <span>{pending.length} demande{pending.length > 1 ? 's' : ''} en attente</span>
            <span aria-hidden="true">·</span>
            <span>{offers.length} offre{offers.length > 1 ? 's' : ''} active{offers.length > 1 ? 's' : ''}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onOpenEntityQr} className="om-btn om-btn-outline">
            <QrCode className="w-4 h-4" aria-hidden="true" />
            <span>QR d’Entité</span>
          </button>
          <button type="button" onClick={() => setShowNew((v) => !v)} className="om-btn om-btn-primary">
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Nouvelle offre</span>
          </button>
        </div>
      </header>

      {/* Sélecteur profil vendeur */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Type d'activité">
        {(['boutique', 'particulier', 'ambulant'] as const).map((k) => (
          <button
            key={k}
            type="button"
            className="om-chip"
            aria-pressed={profileKind === k}
            onClick={() => setProfileKind(k)}
          >
            <Store className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{k === 'boutique' ? 'Commerce fixe' : k === 'particulier' ? 'Particulier (pièce unique)' : 'Ambulant'}</span>
          </button>
        ))}
      </div>

      {/* Formulaire création rapide */}
      {showNew && (
        <form onSubmit={handleCreate} className="om-card p-5 space-y-4 bg-[#f7f7f5]">
          <h2 className="font-semibold text-[#0b0e0d]">Publier une offre avec remise au comptoir</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nom du produit ou service"
              className="min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm"
              required
            />
            <select
              value={uniqueness}
              onChange={(e) => setUniqueness(e.target.value as 'renouvelable' | 'piece_unique')}
              className="min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm"
            >
              <option value="renouvelable">Stock renouvelable</option>
              <option value="piece_unique">Pièce unique</option>
            </select>
            <input
              type="number"
              min="100"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="Prix public (FCFA)"
              className="min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm om-mono"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min="1"
                max="30"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                placeholder="Remise %"
                className="min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm om-mono"
              />
              <input
                type="number"
                min="1"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                placeholder="Stock"
                disabled={uniqueness === 'piece_unique'}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] bg-white text-sm om-mono disabled:opacity-50"
              />
            </div>
          </div>
          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-[#4e565d]">
              Prix net Omni :{' '}
              <strong className="om-mono text-[#143d30]">
                {formatMoney(Math.round(Number(price) * 100 * (1 - Math.min(30, Math.max(1, Number(discount) || 5)) / 100)))}
              </strong>
            </span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowNew(false)} className="om-btn om-btn-outline">Annuler</button>
              <button type="submit" className="om-btn om-btn-pine">Publier</button>
            </div>
          </div>
        </form>
      )}

      {/* File des demandes 15 min */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">Demandes à confirmer (15 min)</h2>
          <span className="text-xs text-[#707880] flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Réponse directe</span>
          </span>
        </div>

        {pending.length === 0 ? (
          <div className="om-card p-6 text-sm text-[#4e565d]">
            Aucune demande en attente pour le moment. Les nouvelles vérifications de quantité apparaîtront ici.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {pending.map((req) => (
              <article key={req.id} className="om-card p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#0b0e0d]">{req.productName}</p>
                    <p className="text-xs text-[#4e565d]">
                      Quantité demandée : <strong className="om-mono">{req.quantity} {req.unitLabel}</strong> · {req.deliveryMode}
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[#b91c1c] shrink-0">
                    {formatRemainingMinutes(req.expiresAt)}
                  </span>
                </div>
                {req.note && <p className="text-xs text-[#707880] italic">« {req.note} »</p>}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onRespondRequest(req.id, 'available', req.quantity)}
                    className="om-btn om-btn-pine min-h-[40px] px-4 text-xs"
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Disponible ({req.quantity})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondRequest(req.id, 'partial', Math.max(1, req.quantity - 1))}
                    className="om-btn om-btn-outline min-h-[40px] px-4 text-xs"
                  >
                    Partiel
                  </button>
                  <button
                    type="button"
                    onClick={() => onRespondRequest(req.id, 'unavailable', 0)}
                    className="om-btn om-btn-ghost min-h-[40px] px-3 text-xs text-[#b91c1c]"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Rupture</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Catalogue & préparation IA Pro */}
      <section className="space-y-4">
        <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">Catalogue & mode de vérification</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {offers.map((offer) => {
            const netMinor = Math.round(offer.originalPriceMinor * (1 - offer.discountPercent / 100));
            return (
              <div key={offer.id} className="om-card p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-[#0b0e0d]">{offer.name}</h3>
                    <p className="text-xs text-[#707880]">{offer.uniqueness === 'piece_unique' ? 'Pièce unique' : `${offer.stockAllocated} ${offer.unit} en stock`}</p>
                  </div>
                  <div className="text-right">
                    <p className="om-mono text-sm font-bold text-[#0b0e0d]">{formatMoney(netMinor)}</p>
                    <p className="text-xs text-[#143d30] font-semibold">-{offer.discountPercent}%</p>
                  </div>
                </div>
                <div className="pt-3 border-t border-[#e4e6e8] flex items-center justify-between gap-2">
                  <span className="text-xs text-[#4e565d] inline-flex items-center gap-1.5">
                    <Sparkles className={`w-3.5 h-3.5 ${offer.availabilitySource === 'ai_pro_sync' ? 'text-[#b8860b]' : 'text-[#707880]'}`} aria-hidden="true" />
                    <span>{offer.availabilitySource === 'ai_pro_sync' ? 'Prêt Synchro IA Pro' : 'Vérification manuelle 15 min'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onToggleOfferSource(offer.id)}
                    className="text-xs font-semibold text-[#143d30] hover:underline"
                  >
                    Basculer
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
