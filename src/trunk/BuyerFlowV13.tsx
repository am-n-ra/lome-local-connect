import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock, MessageSquare, Minus, Plus, ShieldCheck, Truck, Store, X } from 'lucide-react';
import { getAuthToken } from '../auth';
import { createPurchaseIntent, getAvailabilityResponses, getBuyerAvailabilityRequests, getBuyerCreditSummary, requestAvailability } from './api';
import type { BuyerCreditSummary } from './types';
import { canProposePrice, isNegotiable } from './offer-price';
import { availabilitySourceLabel } from './availability-source';
import { useFreshnessTimer } from './useFreshnessTimer';
import { requestCountdownLabel } from './transaction-time';
import { budgetFieldToMinor } from './search-constraints';
import type { PendingAction } from './ui-helpers';
import { formatMoney } from '../domain/currency';

type FlowProduct = { id: string; name: string; priceKind?: string | null; listedPriceMinor?: number | null };
type FlowFacility = { id: string; name: string; latitude?: number | null; longitude?: number | null };
type Stage = 'avail' | 'pending' | 'result' | 'intent';

type BuyerFlowV13Props = {
  facility: FlowFacility;
  product: FlowProduct;
  onClose: () => void;
  onGate?: (action: PendingAction) => boolean;
  onEngagement?: (action: 'buyer-request' | 'buyer-intent') => void;
  walletBalanceMinor?: number | null;
  resumeRequestId?: string | null;
  onRoom?: (transactionId: string) => void;
};

const STEPS: Array<{ id: Stage; label: string }> = [
  { id: 'avail', label: 'Dispo' },
  { id: 'intent', label: 'Intention' },
];

export function BuyerFlowV13({ facility, product, onClose, onGate, onEngagement, resumeRequestId, onRoom }: BuyerFlowV13Props) {
  const [stage, setStage] = useState<Stage>('avail');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);
  const [quantity, setQuantity] = useState('1');
  const [budgetMode, setBudgetMode] = useState<'unlimited' | 'maximum'>('unlimited');
  const [budget, setBudget] = useState('');
  const [proposedPrice, setProposedPrice] = useState('');
  const negotiable = isNegotiable(product.priceKind);
  const quantityValue = Math.max(1, Math.floor(Number(quantity) || 1));
  const [deliveryMode, setDeliveryMode] = useState<'retrait' | 'livraison'>('retrait');
  const [availNote, setAvailNote] = useState('');
  const [requestId, setRequestId] = useState<string | null>(null);
  const [requestExpiresAt, setRequestExpiresAt] = useState<string | null>(null);
  const [requestClosed, setRequestClosed] = useState<'expired' | 'cancelled' | null>(null);
  const [liveResponse, setLiveResponse] = useState<{ priceMinor: number; quantityAvailable: number; status: string; observedAt: string | null; responderKind?: 'seller' | 'automation' } | null>(null);
  const [creditSummary, setCreditSummary] = useState<BuyerCreditSummary | null>(null);
  const pollRef = useRef<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (stage !== 'pending') return;
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [stage]);

  const freshness = useFreshnessTimer(liveResponse?.observedAt ?? null);

  const refreshCredits = useCallback(async () => {
    const token = await getAuthToken();
    if (!token) return;
    const result = await getBuyerCreditSummary({ token });
    if (result.ok && result.data) setCreditSummary(result.data);
  }, []);

  useEffect(() => { void refreshCredits(); }, [refreshCredits]);

  const clearPoll = useCallback(() => {
    if (pollRef.current !== null) { window.clearTimeout(pollRef.current); pollRef.current = null; }
  }, []);

  useEffect(() => clearPoll, [clearPoll]);

  const needAuth = useCallback(async (): Promise<string | null> => {
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) { setError('Connectez-vous pour continuer.'); return null; }
      return token;
    } catch { setError('Session requise.'); return null; }
  }, []);

  useEffect(() => {
    if (!resumeRequestId) return;
    setRequestId(resumeRequestId);
    setStage('pending');
    setRequestClosed(null);
    let closed = false;
    void (async () => {
      const token = await getAuthToken();
      if (!token) return;
      const mine = await getBuyerAvailabilityRequests({ token });
      const found = mine.ok ? mine.data?.requests?.find((r) => r.id === resumeRequestId) : null;
      if (found?.expiresAt) setRequestExpiresAt(found.expiresAt);
      if (found?.requestStatus === 'expired' || found?.requestStatus === 'cancelled') {
        closed = true;
        setRequestClosed(found.requestStatus);
      }
    })();
    let cancelled = false;
    const poll = async (): Promise<void> => {
      const token = await getAuthToken();
      if (!token || cancelled || closed) return;
      const responses = await getAvailabilityResponses({ requestId: resumeRequestId, token });
      const list = responses.ok ? (responses.data?.responses ?? []) : [];
      if (list.length > 0) {
        const r = list[0];
        setLiveResponse({ priceMinor: r.priceMinor ?? 0, quantityAvailable: r.quantityAvailable ?? 0, status: r.status, observedAt: r.observedAt ?? null, responderKind: r.responderKind });
        setStage('result');
      } else {
        pollRef.current = window.setTimeout(poll, 4000);
      }
    };
    void poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeRequestId]);

  const request = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (onGate && !onGate({ kind: 'intent', returnTo: 'flow', facilityId: facility.id, facilityName: facility.name, productId: product.id, productName: product.name, quantity: quantityValue })) return;
    const token = await needAuth();
    if (!token) return;
    setBusy(true); setToast('');
    try {
      const result = await requestAvailability({
        productId: product.id,
        facilityId: facility.id,
        quantity: quantityValue,
        budgetMode,
        budgetMinor: budgetMode === 'maximum' ? budgetFieldToMinor(budget) : null,
        proposedPriceMinor: negotiable ? budgetFieldToMinor(proposedPrice) : null,
        deliveryMode,
        note: availNote.trim().length > 0 ? availNote.trim() : null,
        token,
        idempotencyKey: 'flow-' + crypto.randomUUID(),
      });
      if (result.ok && result.data) {
        setRequestId(result.data.requestId);
        setRequestExpiresAt(result.data.expiresAt ?? null);
        setRequestClosed(null);
        setToast('');
        setError('');
        onEngagement?.('buyer-request');
        setCreditSummary((current) => current ? { ...current, creditsUsed: current.creditsUsed + result.data!.creditCost, creditsRemaining: result.data!.creditsRemaining, monthlyQuota: result.data!.monthlyQuota, plan: result.data!.plan } : { accountId: '', plan: result.data!.plan, monthlyQuota: result.data!.monthlyQuota, creditsUsed: 0, extraCredits: 0, creditsRemaining: result.data!.creditsRemaining, periodMonth: '' });
        void refreshCredits();
        setStage('pending');
        const poll = async (): Promise<void> => {
          const t2 = await getAuthToken();
          if (!t2 || !result.data?.requestId) return;
          const responses = await getAvailabilityResponses({ requestId: result.data.requestId, token: t2 });
          const list = responses.ok ? (responses.data?.responses ?? []) : [];
          if (list.length > 0) {
            const r = list[0];
            setLiveResponse({ priceMinor: r.priceMinor ?? 0, quantityAvailable: r.quantityAvailable ?? 0, status: r.status, observedAt: r.observedAt ?? null, responderKind: r.responderKind });
            setStage('result');
          } else {
            pollRef.current = window.setTimeout(poll, 4000);
          }
        };
        void poll();
      } else {
        setError(result.error?.message ?? 'Demande non prise en compte.');
        setToast('');
      }
    } finally { setBusy(false); }
  }, [busy, needAuth, product.id, facility.id, quantityValue, budgetMode, budget, negotiable, proposedPrice, deliveryMode, availNote, onEngagement, onGate, product.name, facility.name, refreshCredits]);

  useEffect(() => () => { if (pollRef.current !== null) window.clearTimeout(pollRef.current); }, []);

  const createIntent = useCallback(async () => {
    const token = await needAuth();
    if (!token || !requestId) return;
    setBusy(true);
    try {
      const responses = await getAvailabilityResponses({ requestId, token });
      const responseId = responses.ok && responses.data && responses.data.responses[0] ? responses.data.responses[0].id : undefined;
      if (!responseId) { setError('Aucune réponse de dispo à confirmer.'); return; }
      const intent = await createPurchaseIntent({ responseId, token, idempotencyKey: 'intent-' + crypto.randomUUID() });
      if (intent.ok && intent.data) {
        setToast('');
        onEngagement?.('buyer-intent');
        if (onRoom) { onRoom(intent.data.transactionId); return; }
        setError('La transaction est ouverte dans votre espace.');
      } else { setError(intent.error?.message ?? 'Intention non créée.'); }
    } finally { setBusy(false); }
  }, [needAuth, requestId, onEngagement, onRoom]);

  const activeStepIdx = stage === 'intent' ? 1 : 0;

  return (
    <section className="sheet h-mid flow-sheet" data-sheet="flow" role="dialog" aria-modal="true" aria-label="Demande de dispo">
      <div className="handle" />
      <div className="sheet-head">
        <div>
          <div className="eyebrow">{facility.name}</div>
          <h1>{product.name}</h1>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>

      <div className="flow-stepper" aria-label="Étapes avant la transaction">
        {STEPS.map((step, i) => (
          <div key={step.id} className={`flow-step${i === activeStepIdx ? ' on' : i < activeStepIdx ? ' done' : ''}`}>
            <span className="flow-step-num">{i < activeStepIdx ? <Check size={12} /> : i + 1}</span>
            <span>{step.label}</span>
          </div>
        ))}
        <div className="flow-step muted-step">
          <span className="flow-step-num">3</span>
          <span>Chat &amp; QR</span>
        </div>
      </div>

      {error && <p className="form-alert" role="alert">{error}</p>}
      {toast && <p className="sub" role="status">{toast}</p>}

      {stage === 'avail' && (
        <form className="sheet-stack" onSubmit={request}>
          <div className="cardbox">
            <div className="flow-row-head">
              <div>
                <label className="label" htmlFor="flow-qty" style={{ marginTop: 0 }}>Quantité souhaitée</label>
                {product.listedPriceMinor ? (
                  <p className="tiny muted">Prix affiché : {formatMoney(product.listedPriceMinor, 'XOF')} / unité</p>
                ) : null}
              </div>
              <div className="qty-stepper">
                <button
                  type="button"
                  aria-label="Retirer une unité"
                  onClick={() => setQuantity(String(Math.max(1, quantityValue - 1)))}
                >
                  <Minus size={15} />
                </button>
                <input
                  id="flow-qty"
                  type="number"
                  min="1"
                  value={quantity}
                  inputMode="numeric"
                  onChange={(event) => setQuantity(event.target.value.replace(/[^0-9]/g, ''))}
                />
                <button
                  type="button"
                  aria-label="Ajouter une unité"
                  onClick={() => setQuantity(String(quantityValue + 1))}
                >
                  <Plus size={15} />
                </button>
              </div>
            </div>

            <div className="label" style={{ marginTop: 14 }}>Mode de récupération</div>
            <div className="seg-modern">
              <button type="button" className={deliveryMode === 'retrait' ? 'on' : ''} onClick={() => setDeliveryMode('retrait')}>
                <Store size={14} /> Retrait sur place
              </button>
              <button type="button" className={deliveryMode === 'livraison' ? 'on' : ''} onClick={() => setDeliveryMode('livraison')}>
                <Truck size={14} /> Livraison
              </button>
            </div>

            <div className="label" style={{ marginTop: 14 }}>Budget</div>
            <div className="seg-modern">
              <button type="button" className={budgetMode === 'unlimited' ? 'on' : ''} onClick={() => setBudgetMode('unlimited')}>Sans limite</button>
              <button type="button" className={budgetMode === 'maximum' ? 'on' : ''} onClick={() => setBudgetMode('maximum')}>Budget max</button>
            </div>
            {budgetMode === 'maximum' && (
              <input className="field" type="number" min="0" step="0.01" placeholder="Votre plafond (FCFA)" value={budget} onChange={(event) => setBudget(event.target.value)} />
            )}

            {canProposePrice(product.priceKind) ? (
              <div className="field-group" style={{ marginTop: 12 }}>
                <label className="label" htmlFor="flow-proposed" style={{ marginTop: 0 }}>Prix proposé (négociable)</label>
                <input id="flow-proposed" className="field" type="number" min="0" step="0.01" placeholder={product.listedPriceMinor ? `Au plus ${formatMoney(product.listedPriceMinor, 'XOF')}` : 'Votre proposition (FCFA)'} value={proposedPrice} onChange={(event) => setProposedPrice(event.target.value)} />
                <p className="tiny muted" style={{ marginTop: 4 }}>Le vendeur répond librement avec son prix confirmé.</p>
              </div>
            ) : (
              <p className="tiny muted" style={{ marginTop: 10 }}>{product.priceKind === 'fixe' ? 'Offre à prix fixe : le prix affiché s’applique.' : 'Cette offre n’est pas marquée négociable.'}</p>
            )}

            <div className="field-group" style={{ marginTop: 12 }}>
              <label className="label" htmlFor="flow-note" style={{ marginTop: 0 }}>Précision pour le vendeur (optionnel)</label>
              <textarea id="flow-note" className="field lg flow-textarea" placeholder="Couleur, taille, heure d’arrivée…" value={availNote} onChange={(event) => setAvailNote(event.target.value)} />
            </div>
          </div>

          {creditSummary && (
            <div className="flow-meta-row">
              <span className="tiny muted">Solde bulk : {creditSummary.creditsRemaining} crédit{creditSummary.creditsRemaining > 1 ? 's' : ''}</span>
              <span className="status ok">Vérification manuelle gratuite</span>
            </div>
          )}

          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Envoi en cours…' : 'Demander la disponibilité'} <ArrowRight size={15} />
          </button>
          <p className="flow-foot"><ShieldCheck size={13} /> Aucun paiement maintenant : le vendeur confirme d'abord.</p>
        </form>
      )}

      {stage === 'pending' && (
        <div className="sheet-stack">
          <div className="cardbox flow-status-card">
            <div className="flow-status-icon" aria-hidden="true"><Clock size={20} /></div>
            <div className="flow-status-body">
              <b>{requestClosed === 'expired' ? 'Demande expirée' : requestClosed === 'cancelled' ? 'Demande retirée' : 'En attente du vendeur'}</b>
              <p className="tiny muted">
                {requestClosed === 'expired'
                  ? 'Le délai est écoulé. Aucun montant n’a été débité et le stock réservé a été libéré.'
                  : requestClosed === 'cancelled'
                    ? 'Vous avez retiré cette demande. Aucune réponse n’est plus attendue.'
                    : 'Dès que le commerce confirme son stock, vous pouvez ouvrir la salle de chat & QR.'}
              </p>
            </div>
          </div>
          <div className="cardbox">
            <div className="kv"><span>Demande</span><b>{product.name} ×{quantityValue}</b></div>
            <div className="kv"><span>Mode</span><b>{deliveryMode === 'livraison' ? 'Livraison' : 'Retrait sur place'}</b></div>
            {!requestClosed && requestCountdownLabel(requestExpiresAt, nowTick) && (
              <div className="kv"><span>Réponse attendue</span><b className="status gray">{requestCountdownLabel(requestExpiresAt, nowTick)}</b></div>
            )}
          </div>
          <p className="tiny muted" style={{ textAlign: 'center' }}>Omni ne transforme jamais le silence en « disponible ». Mise à jour automatique.</p>
        </div>
      )}

      {stage === 'result' && liveResponse && (
        <div className="sheet-stack">
          <div className="cardbox flow-result-card">
            <div className="flow-result-head">
              <span className="status ok">{liveResponse.quantityAvailable} dispo</span>
              <span className="tiny muted">{availabilitySourceLabel(liveResponse.responderKind)}</span>
            </div>
            <div className="flow-result-price">{formatMoney(liveResponse.priceMinor * quantityValue, 'XOF')}</div>
            <p className="tiny muted">{product.name} ×{quantityValue} ({formatMoney(liveResponse.priceMinor, 'XOF')} / unité)</p>
            <div className={`freshbar${freshness.level === 'stale' ? ' stale' : freshness.level === 'expired' ? ' expired' : ''}`} style={{ marginTop: 10 }}>
              <span className="fdot" />
              Fraîcheur : {freshness.text || "à l'instant"} · allocation Omni
            </div>
          </div>
          <button className="btn" type="button" onClick={() => setStage('intent')}>
            Je veux acheter <ArrowRight size={15} />
          </button>
          <div className="btnrow" style={{ marginTop: 0 }}>
            <button className="btn ghost sm" type="button" onClick={() => setStage('intent')}>Comparer</button>
            <button className="btn ghost sm" type="button" onClick={() => setStage('pending')}>Voir d’autres facilités</button>
          </div>
        </div>
      )}

      {stage === 'intent' && liveResponse && (
        <div className="sheet-stack">
          <div className="cardbox">
            <div className="eyebrow" style={{ marginBottom: 6 }}>Récapitulatif avant ouverture du chat</div>
            <div className="kv"><span>Produit</span><b>{product.name} ×{quantityValue}</b></div>
            <div className="kv"><span>Disponibilité</span><b className="status ok">{liveResponse.quantityAvailable} dispo</b></div>
            <div className="kv"><span>Source</span><b>{availabilitySourceLabel(liveResponse.responderKind)}</b></div>
            <div className="kv"><span>Prix unitaire</span><b>{formatMoney(liveResponse.priceMinor, 'XOF')}</b></div>
            <div className="kv"><span>Total estimé</span><b>{formatMoney(liveResponse.priceMinor * quantityValue, 'XOF')}</b></div>
          </div>
          <div className="auth-value-card">
            <div className="auth-value-row">
              <MessageSquare size={15} />
              <span><b>Salle dédiée :</b> contact vendeur, itinéraire, chat complet et QR débloqués immédiatement.</span>
            </div>
          </div>
          <button className="btn" type="button" disabled={busy} onClick={() => void createIntent()}>
            {busy ? 'Ouverture…' : "Confirmer l'intention"} <ArrowRight size={15} />
          </button>
          <button className="btn ghost sm" type="button" onClick={() => setStage('avail')}>Retour</button>
        </div>
      )}
    </section>
  );
}