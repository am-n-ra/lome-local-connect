import { useState } from 'react';
import { CheckCircle2, Clock, QrCode, Send, Star, WifiOff } from 'lucide-react';
import type { LocalAvailabilityRequest, LocalTransaction } from './types';
import { formatMoney, formatRemainingMinutes } from './dataAdapter';

interface Props {
  requests: LocalAvailabilityRequest[];
  transactions: LocalTransaction[];
  isOnline: boolean;
  onOpenTxnQr: (txn: LocalTransaction) => void;
  onAdvanceTxn: (txnId: string) => void;
  onSendMessage: (txnId: string, text: string) => void;
  onRateTxn: (txnId: string, stars: number) => void;
  onConvertRequestToTxn: (req: LocalAvailabilityRequest) => void;
}

export function ActivityPanel({
  requests,
  transactions,
  isOnline,
  onOpenTxnQr,
  onAdvanceTxn,
  onSendMessage,
  onRateTxn,
  onConvertRequestToTxn,
}: Props) {
  const [draftMsg, setDraftMsg] = useState<Record<string, string>>({});

  return (
    <div className="p-5 space-y-7">
      {!isOnline && (
        <div className="om-card p-3.5 bg-[#fbf7eb] border-[#d4a62a]/40 flex items-center gap-2.5 text-xs text-[#7a5200]">
          <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Mode hors ligne : vos commandes enregistrées restent disponibles sans annulation.</span>
        </div>
      )}

      {/* Reprise des transactions actives */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">Transactions à reprendre</h2>
          <span className="om-mono text-xs text-[#707880]">{transactions.length}</span>
        </div>

        {transactions.length === 0 ? (
          <div className="om-card p-4 text-sm text-[#4e565d]">
            Aucune transaction en cours. Dès qu’un vendeur confirme votre demande, vous pouvez générer votre QR unique ici.
          </div>
        ) : (
          <div className="space-y-4">
            {transactions.map((txn) => (
              <article key={txn.id} className="om-card p-4 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="om-mono text-xs font-bold text-[#143d30]">{txn.omniCode}</p>
                    <h3 className="font-semibold text-[#0b0e0d]">{txn.productName}</h3>
                    <p className="text-xs text-[#4e565d]">
                      {txn.facilityName} · {txn.quantity} {txn.unitLabel}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="om-mono text-sm font-bold text-[#0b0e0d]">{formatMoney(txn.totalMinor, txn.currency)}</p>
                    {txn.savedMinor > 0 && (
                      <p className="text-xs text-[#143d30] font-semibold">-{formatMoney(txn.savedMinor, txn.currency)} économisés</p>
                    )}
                  </div>
                </div>

                {/* Frise d'avancement */}
                <div className="grid grid-cols-4 gap-1 text-[10px] font-semibold text-center">
                  {(['intent', 'qr_ready', 'confirmed', 'completed'] as const).map((stepKey, idx) => {
                    const order = ['intent', 'qr_ready', 'confirmed', 'completed'];
                    const active = order.indexOf(txn.step) >= idx;
                    const label = idx === 0 ? 'Intention' : idx === 1 ? 'QR prêt' : idx === 2 ? 'Validée' : 'Reçue';
                    return (
                      <div key={stepKey} className="space-y-1">
                        <div className={`h-1 rounded-full ${active ? 'bg-[#143d30]' : 'bg-[#e4e6e8]'}`} />
                        <span className={active ? 'text-[#0b0e0d]' : 'text-[#707880]'}>{label}</span>
                      </div>
                    );
                  })}
                </div>

                {/* Actions */}
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => onOpenTxnQr(txn)} className="om-btn om-btn-primary min-h-[40px] px-4 text-xs">
                    <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Voir QR {txn.omniCode}</span>
                  </button>
                  {txn.step !== 'completed' && (
                    <button type="button" onClick={() => onAdvanceTxn(txn.id)} className="om-btn om-btn-outline min-h-[40px] px-4 text-xs">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{txn.step === 'qr_ready' ? 'Confirmer la remise' : 'Étape suivante'}</span>
                    </button>
                  )}
                </div>

                {/* Mini chat de transaction (zéro pub) */}
                <div className="pt-3 border-t border-[#e4e6e8] space-y-2">
                  {txn.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`text-xs px-3 py-2 rounded-xl max-w-[88%] ${
                        m.sender === 'buyer'
                          ? 'bg-[#0b0e0d] text-white ml-auto'
                          : 'bg-[#f3f3f0] text-[#0f1312]'
                      }`}
                    >
                      {m.text}
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const text = (draftMsg[txn.id] ?? '').trim();
                      if (!text) return;
                      onSendMessage(txn.id, text);
                      setDraftMsg((prev) => ({ ...prev, [txn.id]: '' }));
                    }}
                    className="flex gap-2 pt-1"
                  >
                    <input
                      type="text"
                      value={draftMsg[txn.id] ?? ''}
                      onChange={(e) => setDraftMsg((prev) => ({ ...prev, [txn.id]: e.target.value }))}
                      placeholder="Message au vendeur…"
                      className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#e4e6e8] text-xs"
                    />
                    <button type="submit" className="om-btn om-btn-outline min-h-[38px] px-3" aria-label="Envoyer">
                      <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </form>
                </div>

                {txn.step === 'completed' && (
                  <div className="pt-2 border-t border-[#e4e6e8] flex items-center justify-between text-xs">
                    <span className="text-[#4e565d]">Notez l’échange</span>
                    <div className="flex gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => onRateTxn(txn.id, s)}
                          aria-label={`Noter ${s} sur 5`}
                          className="p-1"
                        >
                          <Star
                            className={`w-4 h-4 ${txn.rating && txn.rating >= s ? 'fill-[#d4a62a] text-[#d4a62a]' : 'text-[#cdd1d6]'}`}
                            aria-hidden="true"
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Demandes de disponibilité 15 min */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[#707880]">
          Demandes de disponibilité ({requests.length})
        </h2>
        <div className="space-y-2.5">
          {requests.map((req) => (
            <div key={req.id} className="om-card p-3.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-sm text-[#0b0e0d]">{req.productName}</p>
                  <p className="text-xs text-[#4e565d]">
                    {req.facilityName} · {req.quantity} {req.unitLabel}
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold ${
                    req.status === 'available'
                      ? 'text-[#143d30]'
                      : req.status === 'partial'
                        ? 'text-[#b8860b]'
                        : req.status === 'unavailable'
                          ? 'text-[#b91c1c]'
                          : 'text-[#707880]'
                  }`}
                >
                  {req.status === 'available'
                    ? 'Disponible'
                    : req.status === 'partial'
                      ? `Partiel (${req.availableQuantity})`
                      : req.status === 'unavailable'
                        ? 'Indisponible'
                        : 'En attente'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs text-[#707880]">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" aria-hidden="true" />
                  <span>{req.status === 'pending' ? formatRemainingMinutes(req.expiresAt) : 'Réponse reçue'}</span>
                </span>
                {(req.status === 'available' || req.status === 'partial') && (
                  <button
                    type="button"
                    onClick={() => onConvertRequestToTxn(req)}
                    className="font-semibold text-[#143d30] hover:underline"
                  >
                    Passer au QR
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
