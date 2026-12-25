import { useState } from 'react';
import { Check, Copy, FileText, Info, Lock, ShieldCheck, UserX, X } from 'lucide-react';
import { trapDrawerFocus } from './ui-helpers';

/**
 * Surfaces légales Omni (version pilote, en attente de revue d'un conseil).
 *
 * Couvre explicitement les obligations essentielles : consentement à la création,
 * politique de confidentialité, conditions d'utilisation, mentions légales et
 * exercice des droits (accès, correction, suppression).
 */

/** Contact légal publié. Un seul endroit à changer si le fondateur en publie un autre. */
export const LEGAL_CONTACT = 'contact@sparkafrika.online';

export type LegalSectionId = 'confidentialite' | 'conditions' | 'mentions' | 'supprimer';

type LegalSection = {
  id: LegalSectionId;
  shortLabel: string;
  title: string;
  intro: string;
  rows: [string, string][];
  note?: string;
};

export const LEGAL_SECTIONS: readonly LegalSection[] = [
  {
    id: 'confidentialite',
    shortLabel: 'Confidentialité',
    title: 'Confidentialité',
    intro: "Ce qu'Omni garde, pourquoi, et pendant combien de temps.",
    rows: [
      ['Compte', 'E-mail, prénom et mot de passe (stocké chiffré).'],
      ['Numéro de téléphone', 'Optionnel, déclaré. Omni ne le présente jamais comme vérifié.'],
      ['Activité', 'Recherches, demandes de disponibilité, transactions, avis.'],
      ['Appareil', 'Données techniques minimales pour la carte et les notifications.'],
      ['Pourquoi', 'Faire fonctionner le service (trouver l’offre, confirmer la disponibilité, tracer la transaction), assurer la sécurité et le support.'],
      ['Base légale', 'Votre consentement explicite à la création du compte et l’exécution du service demandé.'],
      ['Cadre de référence', 'Loi togolaise n° 2019-014 (IPDCP), Directive UEMOA n° 01/2023 et Acte additionnel CEDEAO sur la protection des données personnelles.'],
      ['Graphe & k-anonymat', 'Les tendances de demande et de disponibilité sont agrégées par zone et catégorie (seuil minimum de 5 acteurs par cohorte), sans donnée nominative.'],
      ['Combien de temps', 'Le temps nécessaire au service et aux obligations légales (notamment la comptabilité des transactions).'],
      ['Qui y accède', 'Omni et ses prestataires techniques (hébergement, envoi d’e-mails, paiement).'],
    ],
    note: 'Les paramètres de votre compte restent consultables à tout moment depuis Mon compte et dans vos préférences.',
  },
  {
    id: 'conditions',
    shortLabel: 'Conditions',
    title: 'Conditions d’utilisation',
    intro: "Ce qu'Omni fait, et ce qu'Omni ne fait pas.",
    rows: [
      ['Omni met en relation', 'Omni montre où une offre existe, garantit un avantage via le Code Omni et trace la transaction par QR.'],
      ['Double QR (Lieu / Commande)', 'Le QR du lieu ouvre la vitrine et les remises en cours ; le code de commande (OMN-XXXX) est à usage unique et suit toute la transaction (stock réservé, remise garantie, retrait ou livraison).'],
      ['Omni n’est pas le vendeur', 'Le vendeur est responsable de ce qu’il publie : prix, disponibilité, mandat et légalité du bien.'],
      ['Actifs partagés', 'Plusieurs annonceurs peuvent publier sur un même bien (propriétaire vérifié prioritaire, démarcheur mandaté ou annonceur déclaré).'],
      ['Pas de livraison', 'Omni n’exécute pas la livraison et n’est pas un service de transport.'],
      ['Paiement', 'Le portefeuille rechargeable passe par un prestataire de paiement agréé. Omni n’encaisse pas le prix des biens.'],
      ['Vérifiez avant de conclure', 'Une réponse manuelle de plus de 15 minutes ne garantit plus la quantité : exigez une confirmation en direct ou un stock suivi Pro.'],
      ['Publicités sponsorisées', 'Les emplacements sponsorisés sont toujours marqués « Sponsorisé », absents du chat et des paiements, et désactivés pour Acheteur Pro.'],
      ['Usage acceptable', 'Pas de fraude, pas de faux avis, pas de double emploi de Code Omni, pas de contenu illégal.'],
    ],
    note: 'Version pilote publiée pour les tests terrain. Ces conditions sont opposables dès l’ouverture du compte.',
  },
  {
    id: 'mentions',
    shortLabel: 'Mentions',
    title: 'Mentions légales',
    intro: 'Qui édite Omni, et sur quelles données la carte s’appuie.',
    rows: [
      ['Éditeur', `Omni, pilote à Lomé (Togo). Contact : ${LEGAL_CONTACT}.`],
      ['Hébergement', 'Infrastructure d’hébergement cloud, base de données chiffrée au repos et authentification.'],
      ['Carte', '© OpenStreetMap contributors, données sous licence ouverte (ODbL).'],
      ['Signalement', `Pour signaler un contenu, une usurpation de bien ou un problème : ${LEGAL_CONTACT}.`],
    ],
  },
  {
    id: 'supprimer',
    shortLabel: 'Vos données',
    title: 'Vos données : accès, correction, suppression',
    intro: 'Vous gardez la main sur vos données personnelles.',
    rows: [
      ['Accès et correction', 'Vos informations de compte, votre numéro déclaré et vos recherches sauvegardées sont modifiables directement depuis Mon compte.'],
      ['Suppression instantanée', 'Supprimez votre compte en un geste depuis Mon compte (section Supprimer mon compte), dès qu’aucune transaction ouverte n’est en cours.'],
      ['Demande par e-mail', `Pour toute demande complémentaire d’export ou de rectification, écrivez à ${LEGAL_CONTACT} depuis votre adresse de compte.`],
      ['Ce qui est conservé', 'Les enregistrements de transactions clôturées sont conservés anonymisés le temps requis par les obligations comptables, puis purgés.'],
    ],
    note: 'La suppression depuis Mon compte dépublie immédiatement vos offres et détache votre identité sans délai.',
  },
];

function sectionIcon(id: LegalSectionId) {
  if (id === 'confidentialite') return <Lock size={14} aria-hidden="true" />;
  if (id === 'conditions') return <FileText size={14} aria-hidden="true" />;
  if (id === 'mentions') return <Info size={14} aria-hidden="true" />;
  return <UserX size={14} aria-hidden="true" />;
}

type LegalSheetV13Props = {
  initialSection?: LegalSectionId;
  onClose: () => void;
};

/** Une feuille, quatre onglets accessibles : Confidentialité, Conditions, Mentions, Vos données. */
export function LegalSheetV13({ initialSection = 'confidentialite', onClose }: LegalSheetV13Props) {
  const [activeId, setActiveId] = useState<LegalSectionId>(initialSection);
  const [copied, setCopied] = useState(false);

  const activeSection = LEGAL_SECTIONS.find((section) => section.id === activeId) ?? LEGAL_SECTIONS[0];

  const handleCopyContact = async () => {
    try {
      await navigator.clipboard.writeText(LEGAL_CONTACT);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="sheet h-mid" data-sheet="legal" role="dialog" aria-modal="false" aria-label="Informations légales" onKeyDown={trapDrawerFocus}>
      <div className="handle" />
      <div className="sheet-head">
        <div>
          <div className="eyebrow">Informations légales · pilote</div>
          <h1>Vos données et vos droits.</h1>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>

      <div className="editorial-banner holiday mt-8">
        <div className="editorial-banner-head">
          <span className="holiday-pill-badge">Cadre légal</span>
          <span className="gold-pill-badge">Loi Togo 2019-014</span>
        </div>
        <div className="legal-pilot-banner" role="note">
          <ShieldCheck size={16} aria-hidden="true" />
          <p><b>Information transparente (pilote) :</b> ce document décrit ce qu’Omni collecte, pourquoi et comment exercer vos droits sans frais ni compte obligatoire.</p>
        </div>
      </div>

      <div className="legal-tabs" role="tablist" aria-label="Sections légales">
        {LEGAL_SECTIONS.map((section) => {
          const isActive = section.id === activeSection.id;
          return (
            <button
              key={section.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`legal-${section.id}`}
              className={`legal-tab${isActive ? ' active' : ''}`}
              onClick={() => setActiveId(section.id)}
            >
              {sectionIcon(section.id)}
              <span>{section.shortLabel}</span>
            </button>
          );
        })}
      </div>

      <article className="legal-card" role="tabpanel" id={`legal-${activeSection.id}`} aria-label={activeSection.title}>
        <div className="legal-card-head">
          <h2>{activeSection.title}</h2>
          <p>{activeSection.intro}</p>
        </div>
        <dl className="legal-list">
          {activeSection.rows.map(([label, value]) => (
            <div className="legal-kv" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {activeSection.note && <p className="legal-note">{activeSection.note}</p>}
      </article>

      <div className="legal-contact-bar">
        <div className="legal-contact-copy">
          <small>Exercer vos droits ou signaler</small>
          <b>{LEGAL_CONTACT}</b>
        </div>
        <button type="button" className="legal-copy-btn" onClick={() => void handleCopyContact()}>
          {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
          <span>{copied ? 'Copié' : 'Copier'}</span>
        </button>
      </div>

      <p className="legal-foot">Version pilote, susceptible d’évoluer. Elle ne remplace pas un avis juridique.</p>
    </section>
  );
}
