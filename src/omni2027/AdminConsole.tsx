import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type { LocalAdminItem } from './types';

interface Props {
  items: LocalAdminItem[];
  onDecide: (id: string, status: 'approved' | 'rejected') => void;
  onToggleOperational: (id: string) => void;
}

export function AdminConsole({ items, onDecide, onToggleOperational }: Props) {
  const pendingCount = items.filter((i) => i.status === 'pending').length;

  return (
    <div className="p-5 sm:p-6 space-y-8 max-w-5xl mx-auto w-full">
      <header className="space-y-2 border-b border-[#e4e6e8] pb-5">
        <p className="om-kicker">Console Admin & Opérateur terrain</p>
        <h1 className="om-display text-3xl font-semibold text-[#0b0e0d]">Confiance et état opérationnel.</h1>
        <div className="om-meta-line text-xs">
          <span>{pendingCount} dossier{pendingCount > 1 ? 's' : ''} à traiter</span>
          <span aria-hidden="true">·</span>
          <span>Deux dimensions séparées : Confiance & Ouverture</span>
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {items.map((item) => (
          <article key={item.id} className="om-card p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1">
                <p className="text-xs font-bold uppercase tracking-wider text-[#707880]">
                  {item.kind === 'claim' ? 'Revendication' : item.kind === 'report' ? 'Signalement' : 'Visite terrain'} · {item.zone}
                </p>
                <h2 className="font-semibold text-lg text-[#0b0e0d]">{item.facilityName}</h2>
              </div>
              {item.kind === 'report' ? (
                <ShieldAlert className="w-5 h-5 text-[#b91c1c] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-5 h-5 text-[#143d30] shrink-0" aria-hidden="true" />
              )}
            </div>

            <p className="text-sm text-[#4e565d] leading-relaxed">{item.note}</p>

            <div className="flex flex-wrap items-center gap-3 text-xs pt-2 border-t border-[#e4e6e8]">
              <span>
                Confiance :{' '}
                <strong className="text-[#0b0e0d]">
                  {item.trust === 'confirmed' ? 'Confirmée' : item.trust === 'unconfirmed' ? 'Non confirmée' : 'Non revendiquée'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onToggleOperational(item.id)}
                className="font-semibold text-[#143d30] hover:underline"
              >
                État : {item.operationalState === 'ouvert' ? 'Ouvert' : item.operationalState === 'ferme' ? 'Fermé' : 'Temp. indispo.'}
              </button>
            </div>

            {item.status === 'pending' ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onDecide(item.id, 'approved')}
                  className="om-btn om-btn-pine min-h-[40px] px-4 text-xs"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Valider</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDecide(item.id, 'rejected')}
                  className="om-btn om-btn-outline min-h-[40px] px-4 text-xs"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Rejeter</span>
                </button>
              </div>
            ) : (
              <p className={`text-xs font-semibold ${item.status === 'approved' ? 'text-[#143d30]' : 'text-[#b91c1c]'}`}>
                {item.status === 'approved' ? 'Décision enregistrée : Validé' : 'Décision enregistrée : Rejeté'}
              </p>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}
