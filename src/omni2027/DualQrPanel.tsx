import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, QrCode, Search, ShieldCheck } from 'lucide-react';
import type { PublicFacility } from '../trunk/types';
import type { LocalTransaction } from './types';

interface Props {
  activeEntity: PublicFacility | null;
  activeTransaction: LocalTransaction | null;
  initialMode?: 'entity' | 'transaction';
  onVerifyCode: (code: string) => void;
}

export function DualQrPanel({ activeEntity, activeTransaction, initialMode = 'transaction', onVerifyCode }: Props) {
  const [mode, setMode] = useState<'entity' | 'transaction'>(initialMode);
  const [inputCode, setInputCode] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const qrEntityValue = activeEntity
    ? `omni://entity/${activeEntity.id}`
    : 'omni://entity/lome-demo-place';
  const qrTxnValue = activeTransaction
    ? `omni://txn/${activeTransaction.omniCode}`
    : 'omni://txn/OMN-NOEL';
  const displayCode = activeTransaction?.omniCode ?? 'OMN-NOEL';

  const handleCheck = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = inputCode.trim().toUpperCase();
    if (!cleaned) return;
    if (cleaned.startsWith('OMN-')) {
      setFeedback({ ok: true, text: `Code ${cleaned} reconnu : prêt pour validation unique au comptoir.` });
      onVerifyCode(cleaned);
    } else {
      setFeedback({ ok: false, text: 'Format attendu : OMN-XXXX pour une transaction ou un lien QR d’Entité.' });
    }
  };

  return (
    <div className="p-5 space-y-6">
      <div className="space-y-2">
        <p className="om-kicker">Double QR Omni</p>
        <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">Deux codes, deux rôles clairs.</h2>
      </div>

      <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Type de QR">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'entity'}
          onClick={() => setMode('entity')}
          className={`om-chip justify-center ${mode === 'entity' ? 'is-active' : ''}`}
        >
          QR d’Entité
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'transaction'}
          onClick={() => setMode('transaction')}
          className={`om-chip justify-center ${mode === 'transaction' ? 'is-active' : ''}`}
        >
          QR Transaction
        </button>
      </div>

      {mode === 'entity' ? (
        <div className="om-card p-6 flex flex-col items-center text-center space-y-4 bg-white">
          <div className="p-4 rounded-2xl border border-[#e4e6e8] bg-white">
            <QRCodeSVG value={qrEntityValue} size={184} fgColor="#143d30" bgColor="#ffffff" level="M" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[#143d30]">Vitrine physique</p>
            <h3 className="font-semibold text-[#0b0e0d]">{activeEntity?.name ?? 'Marché Frais Adidogomé'}</h3>
            <p className="text-xs text-[#4e565d] max-w-xs">
              À scanner en boutique pour vérifier l’identité du lieu et ouvrir immédiatement son catalogue.
            </p>
          </div>
        </div>
      ) : (
        <div className="om-card p-6 flex flex-col items-center text-center space-y-4 bg-[#0b0e0d] text-white border-[#0b0e0d]">
          <div className="p-4 rounded-2xl bg-white">
            <QRCodeSVG value={qrTxnValue} size={184} fgColor="#0b0e0d" bgColor="#ffffff" level="H" />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-[#d4a62a]">Usage unique sécurisé</p>
            <p className="om-mono text-2xl font-bold tracking-wider text-white">{displayCode}</p>
            <p className="text-xs text-white/75 max-w-xs">
              Présentez ce code au comptoir pour confirmer la remise et figer votre preuve d’achat.
            </p>
          </div>
        </div>
      )}

      {/* Vérification manuelle de code */}
      <form onSubmit={handleCheck} className="om-card p-4 space-y-3">
        <label htmlFor="omni-code-lookup" className="text-xs font-bold uppercase tracking-wider text-[#707880] flex items-center gap-1.5">
          <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Vérifier un code Omni</span>
        </label>
        <div className="flex gap-2">
          <input
            id="omni-code-lookup"
            type="text"
            value={inputCode}
            onChange={(e) => setInputCode(e.target.value)}
            placeholder="OMN-XXXX"
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[#e4e6e8] om-mono text-sm uppercase"
          />
          <button type="submit" className="om-btn om-btn-primary px-4" aria-label="Vérifier le code">
            <Search className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        {feedback && (
          <p className={`text-xs flex items-start gap-1.5 ${feedback.ok ? 'text-[#143d30]' : 'text-[#b91c1c]'}`}>
            {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" /> : <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
            <span>{feedback.text}</span>
          </p>
        )}
      </form>
    </div>
  );
}
