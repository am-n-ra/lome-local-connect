import { annualSellerProPriceLabel, planPriceLabel } from '../domain/plan-labels';
import { COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO, FREE_OFFER_LIMIT } from '../domain/invariants';
import { AUTO_RESPONSE_ABSTENTION } from './auto-response';
import type { ResolvedCurrency } from '../domain/currency';

type PlanRole = 'buyer' | 'seller';

interface PlanRow {
  label: string;
  free: string;
  pro: string;
  /** NR-11 : ce que la ligne veut dire concrètement, en une phrase. */
  explain: string;
}

const BUYER_ROWS: PlanRow[] = [
  { label: 'Recherche, favoris & alertes', free: 'Illimités', pro: 'Illimités', explain: 'Trouvez lieux, services et offres en ligne sans contacter dix vendeurs ni dépendre du bouche-à-oreille.' },
  { label: 'Comparateur', free: `${COMPARE_QUOTA_FREE} établissements`, pro: `${COMPARE_QUOTA_PRO} établissements`, explain: `Comparez prix, distance et stock réel sur jusqu’à ${COMPARE_QUOTA_FREE} lieux en gratuit et ${COMPARE_QUOTA_PRO} en Pro.` },
  { label: 'Demandes groupées (crédits Bulk) / mois', free: '3', pro: '100', explain: 'Un crédit Bulk interroge plusieurs vendeurs en même temps pour savoir qui répond maintenant.' },
  { label: 'Publicités', free: 'Étiquetées', pro: 'Étiquetées', explain: 'Les plans Gratuit et Pro conservent des annonces clairement étiquetées. Le contrôle publicitaire complet est débloqué dans Pro+.' },
];

const SELLER_ROWS: PlanRow[] = [
  { label: 'Offres publiées', free: `${FREE_OFFER_LIMIT} max`, pro: 'Illimitées', explain: `Publiez jusqu’à ${FREE_OFFER_LIMIT} offres par lieu gratuitement, sans plafond en Pro.` },
  { label: 'Emplacements (lieux)', free: '1 inclus', pro: 'Multi-sites', explain: 'Le premier point de vente est inclus. Ajoutez vos succursales sur la même carte.' },
  { label: 'Disponibilité en direct', free: 'Manuelle', pro: 'Automatique', explain: 'Confirmez manuellement ou laissez Omni répondre depuis votre stock alloué.' },
  { label: 'Avantage code Omni', free: 'Libre', pro: 'Libre', explain: 'Définissez librement la remise débloquée par le code de commande Omni, en retrait ou en livraison.' },
  { label: 'Analytics & ventes QR', free: 'Essentiel', pro: 'Avancé', explain: 'Comprenez ce qui se vend, à quel prix, à quelle heure et dans quelle zone grâce à vos QR validés.' },
  { label: 'Campagnes sponsorisées', free: 'Crédits optionnels', pro: 'Ciblage précis', explain: 'Sponsorisez un repère carte ou un résultat de recherche avec étiquette « Sponsorisé » et durée choisie.' },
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
          {role === 'buyer' && <span className="gold-pill-badge">Pro+ : 0 pub ou ciblée</span>}
        </div>
        <div className="editorial-banner-title">
          {role === 'buyer' ? 'Gratuit complet, Pro étendu, Pro+ maîtrisé' : 'Vendre plus vite avec preuve temps réel'}
        </div>
        <p className="tiny muted">
          {role === 'buyer'
            ? 'La recherche reste gratuite. Pro étend le comparateur à 10 lieux et 100 besoins groupés (avec annonces étiquetées). Pro+ ajoute le choix zéro pub ou publicités ciblées.'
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
      {role === 'buyer' && (
        <div className="plans-note mt-8" data-testid="buyer-pro-plus-note">
          <b className="tiny">Acheteur Pro+ : votre choix publicitaire</b>
          <p className="tiny muted mt-4">
            En plus de tous les avantages Acheteur Pro, Pro+ vous laisse décider à tout moment :
            navigation sans aucune publicité, ou uniquement des annonces ciblées selon vos catégories favorites.
          </p>
        </div>
      )}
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
