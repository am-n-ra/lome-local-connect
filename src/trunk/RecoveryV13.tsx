import { relativeAge, transactionStateLabel } from './transaction-time';
import { Skeleton } from './Skeleton';
import type { FacilityCarts } from './facility-cart';
import { cartProductCount } from './facility-cart';
import type { OpenTransactionSummary, PublicFacility } from './types';

/** TF-8 recovery : après une panne, rien n'est perdu. Lecture seule d'états existants. */

export function RecoveryCartRow({ carts, facilities, onOpenFacility }: {
  carts: FacilityCarts;
  facilities: readonly PublicFacility[];
  onOpenFacility: (facility: PublicFacility) => void;
}) {
  const entries = Object.entries(carts).filter(([, ids]) => ids.length > 0);
  const total = entries.reduce((count, [, ids]) => count + ids.length, 0);
  return (
    <div className="cardbox mt-8">
      <div className="kv"><span>Sélection conservée</span><b className="tabular">{total === 0 ? 'Vide' : `Conservé (${total} produit${total === 1 ? '' : 's'})`}</b></div>
      {entries.map(([facilityId]) => {
        const count = cartProductCount(carts, facilityId);
        const facility = facilities.find((item) => item.id === facilityId) ?? null;
        if (!facility) {
          return (
            <div className="kv" key={facilityId}><span>Vendeur hors vue</span><b className="tabular">{count} produit{count === 1 ? '' : 's'}</b></div>
          );
        }
        return (
          <div className="kv" key={facilityId}>
            <span>{facility.name}</span>
            <button className="btn ghost sm btn-auto" type="button" onClick={() => onOpenFacility(facility)}>
              Revoir · {count}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function RecoverySearchRow({ lastQuery, lastLevel, onResume }: {
  lastQuery: string;
  lastLevel: 'offer' | 'entity';
  onResume: (query: string, level: 'offer' | 'entity') => void;
}) {
  return (
    <div className="cardbox mt-8">
      <div className="kv"><span>Dernière recherche</span><b>{lastQuery ? (lastLevel === 'entity' ? 'Conservée · entité' : 'Conservée · offre') : 'Aucune'}</b></div>
      {lastQuery && (
        <div className="kv">
          <span>{lastQuery}</span>
          <button className="btn ghost sm btn-auto" type="button" onClick={() => onResume(lastQuery, lastLevel)}>
            Revenir à ma recherche
          </button>
        </div>
      )}
    </div>
  );
}

export function RecoveryTxnsRow({ transactions, state, onResume }: {
  transactions: OpenTransactionSummary[];
  state: 'idle' | 'loading' | 'error';
  onResume: (transaction: OpenTransactionSummary) => void;
}) {
  return (
    <div className="cardbox mt-8">
      {state === 'loading' && <div className="mt-6"><Skeleton variant="kv" count={3} /></div>}
      <div className="kv"><span>Transactions à reprendre</span><b className="tabular">{transactions.length === 0 ? 'Aucune' : `${transactions.length} active${transactions.length === 1 ? '' : 's'}`}</b></div>
      {state === 'error' && <p className="sheet-alert" role="alert">Reprise momentanément indisponible.</p>}
      {transactions.map((transaction) => (
        <div className="kv" key={transaction.transactionId}>
          <span>{transaction.productName ?? 'Transaction'} · {relativeAge(transaction.lastEventAt)}</span>
          <button className="btn ghost sm btn-auto" type="button" onClick={() => onResume(transaction)}>
            Reprendre · {transactionStateLabel(transaction.state)}
          </button>
        </div>
      ))}
    </div>
  );
}
