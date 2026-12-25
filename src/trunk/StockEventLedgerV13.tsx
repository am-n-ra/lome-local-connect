import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getProductStockEvents } from './api';
import { Skeleton } from './Skeleton';
import type { ProductStockEvent } from './types';

type StockEventLedgerV13Props = { productId: string; onClose: () => void };

const STATE_LABEL: Record<string, string> = {
  en_stock: 'En stock', verifie: 'Vérifié', a_valider: 'À valider', bientot: 'Bientôt',
  draft: 'Brouillon', published: 'Publié', sold_out: 'Épuisé', archived: 'Archivé',
};

export function StockEventLedgerV13({ productId, onClose }: StockEventLedgerV13Props) {
  const [events, setEvents] = useState<ProductStockEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const result = await getProductStockEvents({ token, productId });
      if (result.ok && result.data?.events) setEvents(result.data.events);
    } finally { setLoading(false); }
  }, [productId]);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="sheet h-mid" data-sheet="stockevent" role="region" aria-label="Historique stock">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Historique stock</div><h1>Journal des mouvements</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Retour"><ArrowLeft size={15} /></button>
      </div>
      <div className="editorial-banner mt-8">
        <div className="editorial-banner-head">
          <span className="status gray">Lecture seule</span>
          <span className="ai-ready-pill">Suivi stock en direct</span>
        </div>
        <p className="tiny muted">Chaque validation de QR de Transaction déduit le stock alloué et nourrit l’indicateur instantané.</p>
      </div>
      {loading && <Skeleton variant="kv" count={3} />}
      {!loading && events.length === 0 && <p className="sub">Aucun événement de stock pour ce produit.</p>}
      {!loading && events.length > 0 && (
        <div className="cardbox">
          {events.map((event) => (
            <div className="kv" key={event.id}>
              <span className="tabular">{new Date(event.createdAt).toLocaleString('fr-FR')} · {STATE_LABEL[event.toState] ?? event.toState}</span>
              <b>{event.source}</b>
            </div>
          ))}
        </div>
      )}
      <p className="tiny muted mt-8">Chaque ligne vient d’une transaction ou d’une correction du vendeur.</p>
    </section>
  );
}
