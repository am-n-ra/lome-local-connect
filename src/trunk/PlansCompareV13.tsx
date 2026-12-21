import { planPriceLabel } from '../domain/plan-labels';
import { COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO, FREE_OFFER_LIMIT } from '../domain/invariants';
import { AUTO_RESPONSE_ABSTENTION } from './auto-response';
import type { ResolvedCurrency } from '../domain/currency';

/**
 * Comparatif Free vs Pro, acheteur ET vendeur.
 *
 * Deux exigences fondateur (2026-10-07) :
 *  1. « que le tableau comparatif soit clair … qu'il comprenne dans quoi il s'engage et ce
 *     que ça peut lui apporter » — donc **deux colonnes distinctes** (Gratuit | Pro), pas
 *     une seule ligne `free · pro` où l'on ne sait plus quel chiffre appartient à quel plan.
 *  2. **S'adapter au réel** : chaque ligne est adossée au comportement appliqué, jamais une
 *     promesse. Les valeurs chiffrées viennent des constantes du domaine (`invariants.ts`)
 *     pour que le tableau et le code ne puissent plus diverger (le comparateur affichait
 *     1/5 alors que le Seed porte 3/10).
 *
 * Ce composant est une TABLE (présentation) : les états (actif/expiré/boutons) restent aux
 * cartes existantes de la sheet Plans. Pas de mur : informer, jamais gater.
 */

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
  { label: 'Disponibilité en direct', free: 'Manuelle', pro: 'Automatique', explain: 'Manuelle : vous confirmez chaque demande. Automatique : Omni répond depuis votre stock alloué.' },
  { label: 'Avantage Omni par offre', free: 'Paramétrable', pro: 'Paramétrable', explain: 'Chaque offre inclut un avantage (remise, bonus ou livraison) débloqué via Code/QR Omni.' },
  { label: 'Analytics & suivi', free: 'Essentiel', pro: 'Complet', explain: 'Demandes reçues, temps de réponse, ventes validées par Code Omni et impact de vos remises.' },
  { label: 'Campagnes sponsorisées', free: 'Non', pro: '✓', explain: 'Mettez une offre ou un lieu en avant avec l’étiquette claire « Sponsorisé ».' },
  { label: 'Bonus confiance 20 $', free: '✓', pro: '✓', explain: 'Crédité après 3 ventes qualifiantes auprès d’acheteurs distincts.' },
];

export function PlansCompareV13({ role, currency }: { role: PlanRole; currency: ResolvedCurrency }) {
  const rows = role === 'buyer' ? BUYER_ROWS : SELLER_ROWS;
  const proKey = role === 'buyer' ? 'buyerPro' : 'sellerPro';
  return (
    <div className="cardbox" style={{ marginTop: 10 }}>
      <div className="plans-head" aria-hidden="true"><span /><span>Gratuit</span><span>Pro · {planPriceLabel(proKey, currency)}/mois</span></div>
      {rows.map((row) => (
        <div className="plans-item" key={row.label}>
          <div className="plans-row">
            <span className="plans-label">{row.label}</span>
            <span className="plans-cell">{row.free}</span>
            <span className="plans-cell plans-pro">{row.pro}</span>
          </div>
          <p className="plans-explain">{row.explain}</p>
        </div>
      ))}
      <p className="tiny muted" style={{ marginTop: 8 }}>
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
          <p className="tiny muted" style={{ marginTop: 4 }}>
            L’automate répond à la <b>disponibilité</b>, jamais à la <b>négociation</b> : dans ces
            cas, la demande vous revient et rien n’est décidé à votre place.
          </p>
        </div>
      )}
    </div>
  );
}
