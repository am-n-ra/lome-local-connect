import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  BadgeCheck,
  Banknote,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  Lock,
  Navigation,
  Phone,
  QrCode,
  ShieldCheck,
  Smartphone,
  Star,
  Truck,
  X,
} from 'lucide-react';
import {
  confirmExternalPayment,
  declareExternalPayment,
  getTransaction,
  getTransactionMessages,
  issueBuyerQrToken,
  qrPayload,
  revokeQrToken,
  sendTransactionMessage,
  submitTransactionRating,
  transitionTransaction,
} from './api';
import { deadlineLabel, deadlineState, transactionStateLabel, transactionStateResponsible } from './transaction-time';
import { Skeleton } from './Skeleton';
import { OmniQr } from './OmniQr';
import { priceDisplay } from './price-display';
import { formatMoney } from '../domain/currency';
import { formatOmniTransactionCode, QR_ROLE_DEFINITIONS } from '../domain/omni-core-rules';
import { copyTextSafely } from '../platform/capacitor-bridge';
import { OmniLogo } from './OmniLogo';
import { v25Api, type TransactionV25Status } from './v25-api';
import type { ExternalPaymentMethod, TransactionMessage, TransactionSnapshotResult, TransactionState } from './types';

const STEPS: Array<{ label: string; states: TransactionState[] }> = [
  { label: 'QR', states: ['intent_created', 'qr_ready'] },
  { label: 'Scan', states: ['qr_verified'] },
  { label: 'Paiement', states: ['payment_declared', 'payment_confirmed'] },
  { label: 'Remise', states: ['fulfilment_pending', 'fulfilled'] },
  { label: 'Avis', states: ['received', 'rated', 'closed'] },
];

const TERMINAL: TransactionState[] = ['closed', 'expired', 'rated'];

const BUYER_QUICK_REPLIES = ['Je pars maintenant', 'Je suis devant la boutique', 'Toujours réservé ?'];
const SELLER_QUICK_REPLIES = ['Article prêt à retirer', 'Je vous attends au comptoir', 'Paiement bien reçu'];

function stepIndex(state: TransactionState): number {
  const idx = STEPS.findIndex((step) => step.states.includes(state));
  return idx < 0 ? 2 : idx;
}

interface Props {
  transactionId: string;
  token: string;
  actorRole: 'buyer' | 'seller';
  counterparty: string | null;
  lastEventAt?: string | null;
  onClose: () => void;
  onChanged?: () => void;
  onRoute?: (longitude: number, latitude: number, name: string) => void;
}

export function TransactionRoom({ transactionId, token, actorRole, counterparty, lastEventAt = null, onClose, onChanged, onRoute }: Props) {
  const [txn, setTxn] = useState<TransactionSnapshotResult | null>(null);
  const [messages, setMessages] = useState<TransactionMessage[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [score, setScore] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [v25Meta, setV25Meta] = useState<TransactionV25Status | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const omniCode = formatOmniTransactionCode(transactionId);

  const load = useCallback(async () => {
    const result = await getTransaction({ transactionId, token });
    if (result.ok && result.data) {
      setTxn(result.data);
      setState('ready');
      const v25Res = await v25Api.getTransactionStatus(transactionId, result.data.state).catch(() => null);
      if (v25Res?.ok && v25Res.data) setV25Meta(v25Res.data);
      const unlocked = result.data.state !== 'intent_created' || Boolean(v25Res?.data?.chatUnlocked);
      if (unlocked) {
        const messagesResult = await getTransactionMessages({ transactionId, token }).catch(() => null);
        if (messagesResult?.ok && messagesResult.data) setMessages(messagesResult.data.messages);
      } else {
        setMessages([]);
      }
    } else {
      setState('error');
      setError(result.error?.message ?? 'Transaction indisponible.');
    }
  }, [transactionId, token]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const sendText = useCallback(async (raw: string) => {
    const body = raw.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      const result = await sendTransactionMessage({ transactionId, body, token });
      if (result.ok && result.data) {
        setMessages((current) => [...current, result.data!]);
        setDraft('');
        onChanged?.();
      } else setError(result.error?.message ?? 'Message non envoyé.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Message non envoyé.');
    } finally { setSending(false); }
  }, [sending, transactionId, token, onChanged]);

  const transition = useCallback(async (from: TransactionState, to: TransactionState) => {
    setBusy(true);
    setError('');
    try {
      const result = await transitionTransaction({ transactionId, from, to, actorRole, token });
      if (result.ok) { await load(); onChanged?.(); }
      else setError(result.error?.message ?? 'Transition refusée.');
    } finally { setBusy(false); }
  }, [transactionId, actorRole, token, load, onChanged]);

  const confirmPayment = useCallback(async () => {
    setBusy(true);
    try {
      await confirmExternalPayment({ transactionId, token }).catch(() => null);
      await transition('payment_declared', 'payment_confirmed');
    } finally { setBusy(false); }
  }, [transactionId, token, transition]);

  const declarePayment = useCallback(async (method: ExternalPaymentMethod) => {
    setBusy(true);
    try {
      await declareExternalPayment({ transactionId, method, token }).catch(() => null);
      await transition('qr_verified', 'payment_declared');
    } finally { setBusy(false); }
  }, [transactionId, token, transition]);

  const rate = useCallback(async () => {
    setBusy(true);
    try {
      const result = await submitTransactionRating({ transactionId, score, note: reviewComment.trim(), token });
      if (txn?.sellerFacilityName) {
        await v25Api.publishReview(transactionId, {
          sellerFacilityId: String((txn as unknown as { sellerFacilityId?: string }).sellerFacilityId ?? txn.sellerFacilityName),
          rating: score,
          comment: reviewComment.trim(),
        }).catch(() => null);
      }
      if (result.ok) { await transition('received', 'rated'); }
      else setError(result.error?.message ?? 'Avis non enregistré.');
    } finally { setBusy(false); }
  }, [transactionId, token, score, reviewComment, txn, transition]);

  const acceptOrder = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const res = await v25Api.acceptTransaction(transactionId);
      if (res.ok && res.data) {
        setV25Meta(res.data);
        await load();
        onChanged?.();
      } else {
        setError(res.error ?? 'Acceptation impossible.');
      }
    } finally { setBusy(false); }
  }, [transactionId, load, onChanged]);

  const advanceDelivery = useCallback(async (nextState: 'in_progress' | 'delivered') => {
    setBusy(true);
    setError('');
    try {
      const res = await v25Api.advanceDelivery(transactionId, nextState);
      if (res.ok && res.data) setV25Meta(res.data);
      else setError(res.error ?? 'Mise à jour livraison impossible.');
    } finally { setBusy(false); }
  }, [transactionId]);

  const issueQr = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await issueBuyerQrToken({ transactionId, token });
      if (result.ok && result.data) setQrToken(result.data.token);
      else setError(result.error?.message ?? 'QR non émis.');
    } finally { setBusy(false); }
  }, [transactionId, token]);

  const revokeQr = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await revokeQrToken({ transactionId, token });
      if (result.ok) setQrToken(null);
      else setError(result.error?.message ?? 'QR non révoqué.');
    } finally { setBusy(false); }
  }, [transactionId, token]);

  const copyQr = useCallback(async () => {
    if (!qrToken) return;
    const ok = await copyTextSafely(qrPayload(transactionId, qrToken));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  }, [qrToken, transactionId]);

  const copyOmniCode = useCallback(async () => {
    const ok = await copyTextSafely(omniCode);
    if (ok) {
      setCodeCopied(true);
      window.setTimeout(() => setCodeCopied(false), 1500);
    }
  }, [omniCode]);

  const currentState = txn?.state ?? 'intent_created';
  const idx = stepIndex(currentState);
  const terminal = TERMINAL.includes(currentState);
  const responsible = transactionStateResponsible(currentState);
  const sellerCanValidate = actorRole === 'seller' && currentState === 'qr_ready';
  const myTurn = responsible === actorRole;
  const deadline = deadlineState(currentState, lastEventAt);
  const quickReplies = actorRole === 'buyer' ? BUYER_QUICK_REPLIES : SELLER_QUICK_REPLIES;
  const chatAndContactUnlocked = currentState !== 'intent_created' || Boolean(v25Meta?.chatUnlocked);
  const acceptDeadlineMs = v25Meta?.acceptDeadlineAt ? Date.parse(v25Meta.acceptDeadlineAt) : NaN;
  const remainingSec = Number.isFinite(acceptDeadlineMs) ? Math.max(0, Math.floor((acceptDeadlineMs - nowMs) / 1000)) : 15 * 60;
  const countdownText = `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(remainingSec % 60).padStart(2, '0')}`;

  const listTotal = txn && txn.listPriceMinor !== null ? txn.listPriceMinor * txn.quantity : null;
  const priceView = txn && listTotal !== null
    ? priceDisplay({ prixOriginal: listTotal, prixReduit: txn.netAmountMinor, currency: 'XOF' })
    : null;

  return (
    <section className="sheet room-sheet" data-sheet="room" role="dialog" aria-modal="true" aria-label="Room de transaction">
      <div className="room-header">
        <div className="handle" />
        <div className="sheet-head">
          <div className="room-brand-title">
            <OmniLogo size={24} />
            <div className="room-title-wrap">
              <div className="eyebrow">{actorRole === 'buyer' ? 'Achat en cours' : 'Vente en cours'} · {counterparty ?? 'N/D'}</div>
              <h1>{txn?.productName ?? 'Transaction'}</h1>
            </div>
          </div>
          <div className="room-head-right">
            <span className={`status ${terminal ? 'gray' : 'ink'}`}>{transactionStateLabel(currentState)}</span>
            <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
          </div>
        </div>

        {state === 'ready' && txn && (
          <div className="room-progress" aria-label="Progression de la transaction">
            {STEPS.map((step, i) => {
              const done = i < idx || (currentState === 'closed' && i === idx);
              const active = i === idx && currentState !== 'closed';
              return (
                <div key={step.label} className={`room-progress-step${done ? ' done' : ''}${active ? ' active' : ''}`}>
                  <span className="room-progress-dot">{done ? <Check size={10} /> : i + 1}</span>
                  <span className="room-progress-label">{step.label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="room-scroll">
        {state === 'loading' && <div className="p-12"><Skeleton variant="kv" count={4} /></div>}
        {state === 'error' && <div className="form-alert" role="alert">{error || 'Transaction indisponible.'}</div>}

        {state === 'ready' && txn && (
          <>
            <div className="room-summary-card">
              <div className="room-summary-top">
                <div className="room-summary-item">
                  <b>{txn.productName ?? 'Offre'}</b>
                  <span>{txn.quantity} unité{txn.quantity === 1 ? '' : 's'} · {txn.sellerFacilityName ?? counterparty ?? 'N/D'}</span>
                </div>
                <div className="room-summary-price">
                  <b>{priceView ? priceView.price : formatMoney(txn.netAmountMinor, 'XOF')}</b>
                  {priceView?.original && <span className="old">{priceView.original}</span>}
                </div>
              </div>
              <div className="room-summary-meta">
                {priceView?.promo && <span className="status ok">{priceView.promo}{txn.couponCode ? ` · ${txn.couponCode}` : ''}</span>}
                {!priceView && txn.couponCode && <span className="status ok">{txn.couponCode}</span>}
                <span className="tiny muted">
                  {sellerCanValidate ? 'À vous de valider' : responsible === 'system' ? 'Système' : responsible === 'buyer' ? "Tour de l'acheteur" : 'Tour du vendeur'}
                </span>
                {txn.cemented && <span className="tiny muted">Prix validé</span>}
              </div>
              <div className="room-summary-details">
                {txn.sellerPaymentMethods && txn.sellerPaymentMethods.length > 0 && (
                  <span>Paiement : {txn.sellerPaymentMethods.map((m) => (m === 'cash' ? 'Espèces' : 'Mobile Money')).join(' · ')}</span>
                )}
                {chatAndContactUnlocked && (txn.sellerContactPhone || txn.sellerContactWhatsapp) && actorRole === 'buyer' && (
                  <span className="room-contact-inline"><Phone size={12} /> {txn.sellerContactPhone ?? txn.sellerContactWhatsapp}</span>
                )}
                {!chatAndContactUnlocked && actorRole === 'buyer' && (
                  <span className="tiny muted room-contact-inline"><Lock size={12} /> Contact débloqué après acceptation vendeur</span>
                )}
              </div>
              {v25Meta?.pqcProofEnvelope && (
                <div className="v25-pqc-pill mt-6">
                  <ShieldCheck size={12} /> Scellé {v25Meta.pqcProofEnvelope.algorithms.postQuantumSig} · {v25Meta.pqcProofEnvelope.keyId}
                </div>
              )}
              {actorRole === 'buyer' && onRoute && txn.sellerFacilityLatitude !== null && txn.sellerFacilityLongitude !== null && (
                <button
                  className="btn ghost sm mt-10"
                  type="button"
                  onClick={() => { onClose(); onRoute(txn.sellerFacilityLongitude!, txn.sellerFacilityLatitude!, txn.sellerFacilityName ?? counterparty ?? ''); }}
                >
                  <Navigation size={14} /> Itinéraire vers le vendeur
                </button>
              )}
            </div>

            {!terminal && (
              <div className="room-notice">
                <b>Reprise garantie sans annulation :</b> fermer cette fenêtre ne coupe pas votre commande. Vous pouvez y revenir à tout moment depuis votre activité.
              </div>
            )}

            {deadline && (
              <div className="room-notice">
                ⏱ {deadlineLabel(deadline.minutesLeft)}. Pensez à finaliser votre commande avant ce délai.
              </div>
            )}

            {sellerCanValidate && (
              <div className="room-action-card">
                <div className="eyebrow">Vendeur · Demande entrante</div>
                <b>Cette disponibilité est devenue une intention d'achat</b>
                <p className="tiny muted">
                  Valider verrouille la transaction comme un scan de QR de transaction, applique la remise promise et déduit votre allocation Omni.
                </p>
                <div className="kv mt-6">
                  <span>Montant</span>
                  <b>
                    {formatMoney(txn.netAmountMinor, 'XOF')}
                    {listTotal !== null && listTotal > txn.netAmountMinor && (
                      <span className="old">{formatMoney(listTotal, 'XOF')}</span>
                    )}
                  </b>
                </div>
                {listTotal !== null && listTotal > txn.netAmountMinor && (
                  <div className="kv"><span>Remise Omni</span><b className="vmark">−{formatMoney(listTotal - txn.netAmountMinor, 'XOF')}</b></div>
                )}
                <button className="btn mt-10" type="button" disabled={busy} onClick={() => void transition('qr_ready', 'qr_verified')}>
                  <BadgeCheck size={15} /> Valider · ouvre le chat de transaction
                </button>
              </div>
            )}

            {actorRole === 'buyer' && (currentState === 'qr_ready' || currentState === 'intent_created') && (
              <div className="room-qr-card">
                <div className="room-qr-head">
                  <div>
                    <div className="eyebrow">Votre QR de transaction</div>
                    <p className="tiny muted">{QR_ROLE_DEFINITIONS.transaction.summary}</p>
                  </div>
                  <OmniLogo size={26} />
                </div>
                <div className="code-pill-omni mono-code" aria-label={`Code Omni ${omniCode}`}>
                  <span>{omniCode}</span>
                  <button type="button" className="code-pill-copy" onClick={() => void copyOmniCode()}>
                    <Copy size={12} /> {codeCopied ? 'Copié' : 'Copier'}
                  </button>
                </div>
                {qrToken ? (
                  <>
                    <div className="room-qr-box">
                      <OmniQr value={qrPayload(transactionId, qrToken)} size={152} />
                    </div>
                    <div className="btnrow mt-10">
                      <button className="btn ghost sm" type="button" onClick={() => void copyQr()}><Copy size={14} /> {copied ? 'Copié' : 'Copier le code'}</button>
                      <button className="btn ghost sm" type="button" disabled={busy} onClick={() => void revokeQr()}>Révoquer</button>
                    </div>
                  </>
                ) : (
                  <>
                    <button className="btn mt-10" type="button" disabled={busy} onClick={() => void issueQr()}>
                      <QrCode size={15} /> {txn?.qrState?.issued ? 'Ré-émettre mon QR' : 'Émettre mon QR'}
                    </button>
                    {txn?.qrState?.issued && (
                      <p className="tiny muted mt-6">
                        {txn.qrState.active
                          ? "Un QR est déjà émis et encore valable. Par sécurité, son image n'est pas rechargée : ré-émettre le remplace."
                          : 'Le QR précédent a expiré. Ré-émettre en crée un nouveau.'}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {currentState === 'expired' && (
              <div className="room-notice warn">
                Cette intention n'a pas été vérifiée à temps. <b>Rien n'a été débité</b>. La réservation de stock a été libérée.
              </div>
            )}

            <div className="room-chat-section">
              <div className="room-chat-divider">
                <span>Conversation de cette transaction</span>
              </div>
              {!chatAndContactUnlocked ? (
                <div className="v25-lock-card">
                  <div className="inline-row-between">
                    <span className="v25-org-title"><Lock size={15} /> <b>Salon verrouillé en attente du vendeur</b></span>
                    <span className="status warn mono-code"><Clock3 size={12} /> {countdownText}</span>
                  </div>
                  <p className="tiny muted mt-6">
                    La discussion et les coordonnées du vendeur s’ouvriront automatiquement dès que la commande sera acceptée. Délai maximal : 15 minutes.
                  </p>
                  {actorRole === 'seller' && (
                    <button type="button" className="btn ok sm mt-8" disabled={busy} onClick={() => void acceptOrder()}>
                      <BadgeCheck size={14} /> Accepter la commande et ouvrir le salon
                    </button>
                  )}
                </div>
              ) : messages.length > 0 ? (
                <div className="room-chatlog" aria-label="Conversation transaction">
                  {messages.map((message) => {
                    const isMe = message.senderRole === actorRole;
                    return (
                      <div className={`room-msg ${isMe ? 'me' : 'them'}`} key={message.id}>
                        <div className="room-msg-body">{message.body}</div>
                        <small>
                          {isMe ? 'Vous' : (counterparty ?? 'Interlocuteur')} ·{' '}
                          {new Date(message.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                        </small>
                      </div>
                    );
                  })}
                  <div ref={threadEndRef} />
                </div>
              ) : (
                <div className="room-empty-chat">
                  <ShieldCheck size={16} />
                  <p>Salon ouvert. Écrivez ici pour coordonner l’heure, le point de rendez-vous ou la remise.</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {state === 'ready' && txn && (
        <div className="room-footer">
          {error && <p className="form-alert mb-8" role="alert">{error}</p>}

          {!terminal && myTurn && (
            <div className="room-turn-actions">
              {actorRole === 'buyer' && currentState === 'qr_verified' && (() => {
                const methods = txn.sellerPaymentMethods && txn.sellerPaymentMethods.length > 0
                  ? txn.sellerPaymentMethods
                  : ['mobile_money', 'cash'];
                return (
                  <div className="btnrow mt-0">
                    {methods.includes('mobile_money') && (
                      <button className="btn" type="button" disabled={busy} onClick={() => void declarePayment('mobile_money')}>
                        <Smartphone size={15} /> Payer (Mobile Money)
                      </button>
                    )}
                    {methods.includes('cash') && (
                      <button className="btn ghost" type="button" disabled={busy} onClick={() => void declarePayment('cash')}>
                        <Banknote size={15} /> Payer (cash)
                      </button>
                    )}
                    <button className="btn ghost" type="button" disabled aria-disabled="true">
                      Portefeuille Omni · Bientôt
                    </button>
                  </div>
                );
              })()}
              {actorRole === 'seller' && chatAndContactUnlocked && !terminal && (
                <div className="btnrow mt-6">
                  <button
                    className={`btn ghost sm${v25Meta?.deliveryState === 'in_progress' ? ' on' : ''}`}
                    type="button"
                    disabled={busy || v25Meta?.deliveryState === 'delivered'}
                    onClick={() => void advanceDelivery('in_progress')}
                  >
                    <Truck size={13} /> En cours de livraison
                  </button>
                  <button
                    className={`btn ghost sm${v25Meta?.deliveryState === 'delivered' ? ' on' : ''}`}
                    type="button"
                    disabled={busy || v25Meta?.deliveryState === 'delivered'}
                    onClick={() => void advanceDelivery('delivered')}
                  >
                    <CheckCircle2 size={13} /> Livraison terminée
                  </button>
                </div>
              )}
              {actorRole === 'buyer' && currentState === 'fulfilled' && (
                <button className="btn ok" type="button" disabled={busy} onClick={() => void transition('fulfilled', 'received')}>
                  <CheckCircle2 size={15} /> Confirmer la réception
                </button>
              )}
              {actorRole === 'buyer' && currentState === 'received' && (
                <div className="v25-review-box">
                  <div className="room-rating-bar">
                    <div className="room-stars" aria-label="Note">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={n <= score ? 'on' : ''}
                          onClick={() => setScore(n)}
                          aria-label={`Note ${n} sur 5`}
                        >
                          <Star size={16} fill={n <= score ? 'currentColor' : 'none'} />
                        </button>
                      ))}
                    </div>
                    <button className="btn ok sm btn-auto" type="button" disabled={busy} onClick={() => void rate()}>
                      Publier l’avis
                    </button>
                  </div>
                  <input
                    type="text"
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.currentTarget.value)}
                    placeholder="Partagez votre retour public sur ce vendeur (optionnel)"
                    maxLength={400}
                    className="mt-6"
                  />
                </div>
              )}
              {actorRole === 'seller' && currentState === 'payment_declared' && (
                <button className="btn ok" type="button" disabled={busy} onClick={() => void confirmPayment()}>
                  <BadgeCheck size={15} /> Confirmer le paiement
                </button>
              )}
              {actorRole === 'seller' && currentState === 'payment_confirmed' && (
                <button className="btn" type="button" disabled={busy} onClick={() => void transition('payment_confirmed', 'fulfilment_pending')}>
                  Enregistrer l’exécution
                </button>
              )}
              {actorRole === 'seller' && currentState === 'fulfilment_pending' && (
                <button className="btn ok" type="button" disabled={busy} onClick={() => void transition('fulfilment_pending', 'fulfilled')}>
                  <CheckCircle2 size={15} /> Marquer la remise
                </button>
              )}
            </div>
          )}

          {!terminal && chatAndContactUnlocked && (
            <>
              <div className="room-quick-replies" aria-label="Réponses rapides">
                {quickReplies.map((reply) => (
                  <button
                    key={reply}
                    type="button"
                    disabled={sending}
                    onClick={() => void sendText(reply)}
                  >
                    {reply}
                  </button>
                ))}
              </div>
              <form className="room-composer" onSubmit={(event) => { event.preventDefault(); void sendText(draft); }}>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Écrire un message…"
                  aria-label="Message de la transaction"
                  maxLength={1000}
                />
                <button type="submit" aria-label="Envoyer" disabled={sending || !draft.trim()}>
                  <ArrowUp size={16} />
                </button>
              </form>
            </>
          )}

          {terminal && (
            <button className="btn ghost sm mt-8 btn-muted" type="button" disabled aria-disabled="true">
              Signaler un problème · bientôt
            </button>
          )}
        </div>
      )}
    </section>
  );
}
