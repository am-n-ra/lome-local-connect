import { annualSellerProPriceLabel, planPriceLabel } from '../domain/plan-labels';
import { COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO, FREE_OFFER_LIMIT } from '../domain/invariants';
import { AUTO_RESPONSE_ABSTENTION } from './auto-response';
import type { ResolvedCurrency } from '../domain/currency';

type PlanRole = 'buyer' | 'seller';

interface PlanRow {
  label: string;
  free: string;
  pro: string;
  /** NR-11 — ce que la ligne veut dire concrètement, en une phrase. */
  explain: string;
}

const BUYER_ROWS: PlanRow[] = [
  { label: 'Recherche, favoris & alertes', free: 'Illimités', pro: 'Illimités', explain: 'Chercher, garder vos favoris et être alerté restent gratuits dans tous les plans.' },
  { label: 'Comparateur', free: `${COMPARE_QUOTA_FREE} établissements`, pro: `${COMPARE_QUOTA_PRO} établissements`, explain: `Comparez jusqu’à ${COMPARE_QUOTA_FREE} lieux en gratuit et ${COMPARE_QUOTA_PRO} en Pro.` },
  { label: 'Demandes groupées (crédits Bulk) / mois', free: '3', pro: '100', explain: '1 crédit Bulk permet d’interroger jusqu’à 100 entités en parallèle, calibré selon les vendeurs disponibles.' },
  { label: 'Publicités in-app', free: 'Discrètes', pro: 'Aucune', explain: 'Les annonces sponsorisées sont toujours étiquetées et absentes du chat, des paiements et des écrans Pro.' },
];

const SELLER_ROWS: PlanRow[] = [
  { label: 'Offres publiées', free: `${FREE_OFFER_LIMIT} max`, pro: 'Illimitées', explain: `Publiez jusqu’à ${FREE_OFFER_LIMIT} offres par lieu en gratuit, sans plafond en Pro.` },
  { label: 'Emplacements (lieux)', free: '1 inclus', pro: 'Additionnels', explain: 'Le premier lieu est inclus. Ajoutez d’autres succursales selon vos besoins.' },
  { label: 'Disponibilité en direct', free: 'Manuelle', pro: 'Automatique', explain: 'Manuelle : vous confirmez sous 15 min. Automatique : Omni répond depuis votre stock alloué et prépare le relais assistant Pro.' },
  { label: 'Avantage Omni par offre', free: 'Paramétrable', pro: 'Paramétrable', explain: 'Chaque offre porte une remise (-1 % à -30 %) débloquée par le code de commande Omni, en retrait ou en livraison.' },
  { label: 'Analytics & suivi', free: 'Essentiel', pro: 'Complet', explain: 'Demandes reçues, temps de réponse, ventes validées par Code Omni et impact de vos remises.' },
  { label: 'Campagnes sponsorisées', free: 'Non', pro: '✓', explain: 'Mettez une offre ou un lieu en avant avec l’étiquette claire « Sponsorisé ».' },
  { label: 'Bonus confiance 20 $', free: '✓', pro: '✓', explain: 'Crédité après 3 ventes qualifiantes auprès d’acheteurs distincts.' },
];

export function PlansCompareV13({ role, currency }: { role: PlanRole; currency: ResolvedCurrency }) {
  const rows = role === 'buyer' ? BUYER_ROWS : SELLER_ROWS;
  const proKey = role === 'buyer' ? 'buyerPro' : 'sellerPro';
  return (
    <div className="cardbox mt-10">
      <div className="editorial-banner holiday mt-0">
        <div className="editorial-banner-head">
          <span className="holiday-pill-badge">{role === 'buyer' ? 'Acheteur · Noël' : 'Vendeur · Noël'}</span>
          {role === 'seller' && <span className="ai-ready-pill">Option annuelle · {annualSellerProPriceLabel(currency)}</span>}
          {role === 'buyer' && <span className="gold-pill-badge">Zéro pub en Pro</span>}
        </div>
        <div className="editorial-banner-title">
          {role === 'buyer' ? 'Gratuit complet, Pro sans limites' : 'Vendre plus vite avec preuve temps réel'}
        </div>
        <p className="tiny muted">
          {role === 'buyer'
            ? 'La recherche et la reprise sans annulation restent gratuites. Pro étend le comparateur à 10 lieux et 100 besoins groupés.'
            : 'Le suivi automatique Pro prépare l’assistant temps réel pour vos demandes de disponibilité tout en gardant vos transactions tracées.'}
        </p>
      </div>
      <div className="plans-head mt-8" aria-hidden="true"><span /><span>Gratuit</span><span className="tabular">Pro · {planPriceLabel(proKey, currency)}</span></div>
      {rows.map((row) => (
        <div className="plans-item" key={row.label}>
          <div className="plans-row">
            <span className="plans-label">{row.label}</span>
            <span className="plans-cell tabular">{row.free}</span>
            <span className="plans-cell plans-pro tabular">{row.pro}</span>
          </div>
          <p className="plans-explain">{row.explain}</p>
        </div>
      ))}
      <p className="tiny muted mt-8">
        Les deux colonnes disent ce que chaque plan <b>permet</b>. Aucune ligne ne masque une
        offre : le gratuit reste utilisable, le Pro lève les plafonds.
      </p>
      {role === 'seller' && (
        <div className="plans-note" data-testid="pro-abstention">
          <b className="tiny">Quand la réponse automatique s’abstient</b>
          <ul>
            {(Object.keys(AUTO_RESPONSE_ABSTENTION) as Array<keyof typeof AUTO_RESPONSE_ABSTENTION>).map((reason) => (
              <li key={reason} className="tiny muted">{AUTO_RESPONSE_ABSTENTION[reason]}</li>
            ))}
          </ul>
          <p className="tiny muted mt-6">
            L’automate répond à la <b>disponibilité</b>, jamais à la <b>négociation</b> : dans ces
            cas, la demande vous revient et rien n’est décidé à votre place.
          </p>
        </div>
      )}
    </div>
  );
}
