import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getSellerAvailabilityQueue, requestSellerAvailabilityResponse } from './api';
import type { SellerAvailabilityRequest } from './types';
import { formatMoney } from '../domain/currency';
import { relativeAge, requestCountdownLabel } from './transaction-time';
import { defaultSellerReply } from './ui-helpers';

type SellerReplyV13Props = { onClose: () => void };

type ReplyDraft = { status: 'available' | 'partial' | 'unavailable'; quantity: string; price: string; message: string };

function seedFor(request: SellerAvailabilityRequest): ReplyDraft {
  if (!(request.availableStock > 0)) return { status: 'unavailable', quantity: '', price: '', message: '' };
  const seed = defaultSellerReply(request);
  return { status: seed.status, quantity: seed.quantity, price: seed.price, message: '' };
}

function answeredLabel(status: string): string {
  if (status === 'available') return 'Disponible';
  if (status === 'partial') return 'Partiellement disponible';
  if (status === 'unavailable') return 'Indisponible';
  if (status === 'corrected') return 'Corrigée';
  return 'Répondue';
}

export function SellerReplyV13({ onClose }: SellerReplyV13Props) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [queue, setQueue] = useState<SellerAvailabilityRequest[]>([]);
  const [reply, setReply] = useState<Record<string, ReplyDraft>>({});

  const patch = useCallback((id: string, p: Partial<ReplyDraft>) => {
    const request = queue.find((r) => r.id === id);
    if (!request) return;
    setReply((current) => ({ ...current, [id]: { ...(current[id] ?? seedFor(request)), ...p } }));
  }, [queue]);

  const load = useCallback(async () => {
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour gérer votre commerce.'); return; }
      const result = await getSellerAvailabilityQueue({ token });
      if (result.ok && result.data) setQueue(result.data.requests);
      else setError(result.error?.message ?? 'File de demandes indisponible.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'File de demandes indisponible.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const submit = useCallback(async (request: SellerAvailabilityRequest) => {
    const draft = reply[request.id];
    if (!draft || busy) return;
    if (draft.status !== 'unavailable') {
      const qty = Number(draft.quantity);
      if (!draft.quantity || !Number.isInteger(qty) || qty < 1) { setError('Indiquez une quantité disponible (entier ≥ 1).'); return; }
      if (qty > request.availableStock) { setError(`Vous ne pouvez offrir que ${request.availableStock} (stock offertable). Réduisez la quantité ou répondez « Partiel ».`); return; }
      if (draft.price.trim() === '' || !(Number(draft.price) >= 0)) { setError('Indiquez un prix unitaire (0 ou plus).'); return; }
    }
    const token = await getAuthToken();
    if (!token) { setError('Connectez-vous pour répondre.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = await requestSellerAvailabilityResponse({
        requestId: request.id,
        facilityId: request.facilityId,
        productId: request.productId,
        status: draft.status,
        quantityAvailable: draft.status === 'unavailable' ? null : Math.round(Number(draft.quantity) || 0),
        priceMinor: draft.price && Number(draft.price) > 0 ? Math.round(Number(draft.price) * 100) : null,
        sellerMessage: draft.message.trim() ? draft.message.trim() : null,
        token,
        idempotencyKey: 'seller-reply-' + request.id + '-' + crypto.randomUUID(),
      });
      if (result.ok) {
        setReply((current) => { const next = { ...current }; delete next[request.id]; return next; });
        await load();
        setToast('Réponse envoyée au client.');
      } else {
        setError(result.error?.message ?? 'Réponse non envoyée.');
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Réponse non envoyée.');
    } finally { setBusy(false); }
  }, [reply, busy, load]);

  return (
    <section className="sheet h-mid" data-sheet="seller-reply" role="region" aria-label="Répondre aux demandes">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Espace vendeur · Temps réel</div><h1>Répondre aux demandes</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>
      <div className="avail-honest-box mt-8">
        <div>
          <strong>Fiabilité à l’instant</strong>
          <span>Une réponse manuelle reste confirmée 15 min pour la quantité exacte demandée. Le suivi Pro prépare la réponse automatisée sans jamais gonfler votre stock.</span>
        </div>
        <span className="ai-ready-pill">Prêt assistant Pro</span>
      </div>
      {error && <p className="sheet-alert" role="alert">{error}</p>}
      {toast && <p className="sheet-notice" role="status">{toast}</p>}
      {busy && <p className="tiny muted mt-6">Envoi en cours…</p>}
      {queue.length === 0 && !busy && (
        <p className="sub mt-8">Aucune demande en attente. Dès qu’un acheteur vérifie la disponibilité d’un article chez vous, sa demande apparaît ici en direct.</p>
      )}
      <div className="cat-list">
        {queue.map((request) => {
          const draft = reply[request.id] ?? seedFor(request);
          const answered = request.responseStatus !== null;
          const editing = reply[request.id] !== undefined;
          const countdown = !answered ? requestCountdownLabel(request.expiresAt) : null;
          return (
            <article key={request.id} className="cat-item">
              <div className="inline-action-row">
                <div>
                  <b className="tabular">{request.productName} ×{request.requestedQuantity}</b>
                  <br />
                  <span className="tiny muted">{request.facilityName}</span>
                </div>
                <span className={answered ? 'status ok' : 'status gray'}>{answered ? 'Répondu' : request.freshness}</span>
              </div>
              {countdown && <p className="tiny muted tabular">{countdown}</p>}
              <div className="reply-chips">
                <span className="reply-chip">{request.deliveryMode === 'livraison' ? 'Livraison' : 'Retrait'}</span>
                {request.budgetMinor !== null && <span className="reply-chip">≤ {formatMoney(request.budgetMinor, 'XOF')}</span>}
                {request.proposedPriceMinor !== null && <span className="reply-chip">Propose {formatMoney(request.proposedPriceMinor, 'XOF')}</span>}
              </div>
              {request.proposedPriceMinor !== null && (
                <p className="tiny muted">L’acheteur propose un prix : c’est une ouverture, pas un engagement. Votre prix cité reste celui qui engage la transaction.</p>
              )}
              {request.requestNote && <p className="tiny muted">« {request.requestNote} »</p>}
              {!answered && request.availableStock <= 0 && (
                <p className="cat-checklist">Stock offertable : 0. Répondez « Indisponible » tant que vous n’avez pas remis d’unités en stock.</p>
              )}
              {!answered && request.availableStock > 0 && request.availableStock < request.requestedQuantity && (
                <p className="cat-checklist tabular">Stock offertable : {request.availableStock}, inférieur aux {request.requestedQuantity} demandés. Répondez « Stock partiel » avec au plus {request.availableStock}.</p>
              )}
              {answered && !editing ? (
                <div className="reply-answered">
                  <p className="sub">
                    <b>{answeredLabel(request.responseStatus as string)}</b>
                    {request.responseObservedAt ? ` · répondu ${relativeAge(request.responseObservedAt)}` : ''}
                  </p>
                  <p className="tiny muted">L’acheteur a été prévenu dans ses notifications. Vous pouvez corriger votre réponse si besoin.</p>
                  <div>
                    <button className="btn ghost sm btn-auto" type="button" disabled={busy} onClick={() => patch(request.id, {})}>Corriger la réponse</button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="btnrow mt-6">
                    <button
                      type="button"
                      className="btn ok sm"
                      disabled={busy || request.availableStock <= 0}
                      onClick={() => patch(request.id, { status: 'available', quantity: String(Math.min(request.requestedQuantity, request.availableStock)) })}
                    >
                      Oui ({Math.min(request.requestedQuantity, request.availableStock)} dispo)
                    </button>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy || request.availableStock <= 0}
                      onClick={() => patch(request.id, { status: 'partial', quantity: String(Math.max(1, Math.min(request.requestedQuantity - 1, request.availableStock))) })}
                    >
                      Stock partiel
                    </button>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy}
                      onClick={() => patch(request.id, { status: 'unavailable', message: 'Rupture momentanée.' })}
                    >
                      Rupture
                    </button>
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={busy}
                      onClick={() => patch(request.id, { status: 'unavailable', message: 'Boutique fermée ou urgence temporaire.' })}
                    >
                      Fermé / Urgence
                    </button>
                  </div>
                  <div className="reply-seg" role="group" aria-label="Statut de disponibilité">
                    {(['available', 'partial', 'unavailable'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={draft.status === s ? 'active' : ''}
                        onClick={() => patch(request.id, { status: s })}
                      >
                        {s === 'available' ? 'Dispo' : s === 'partial' ? 'Partiel' : 'Indispo'}
                      </button>
                    ))}
                  </div>
                  {draft.status !== 'unavailable' && (
                    <div className="form-row-2 mt-8">
                      <input className="input" type="number" min="0" placeholder="Qté dispo" value={draft.quantity} onChange={(e) => patch(request.id, { quantity: e.target.value })} />
                      <input className="input" type="number" min="0" step="0.01" placeholder="Prix (FCFA)" value={draft.price} onChange={(e) => patch(request.id, { price: e.target.value })} />
                    </div>
                  )}
                  <textarea className="reply-note" placeholder="Message au client (optionnel)…" value={draft.message} onChange={(e) => patch(request.id, { message: e.target.value })} />
                  <p className="tiny muted mt-4">Après 2 demandes consécutives sans réponse, le lieu repasse automatiquement en « À confirmer ».</p>
                  <button className="btn ok mt-8" type="button" disabled={busy} onClick={() => void submit(request)}>Envoyer la réponse</button>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}