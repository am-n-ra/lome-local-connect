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
      ['Combien de temps', 'Le temps nécessaire au service et aux obligations légales (notamment la comptabilité des transactions).'],
      ['Qui y accède', 'Omni et ses prestataires techniques (hébergement, envoi d’e-mails, paiement).'],
    ],
    note: 'Version pilote. La politique de confidentialité complète, opposable, est en cours de finalisation avec un conseil qualifié.',
  },
  {
    id: 'conditions',
    shortLabel: 'Conditions',
    title: 'Conditions d’utilisation',
    intro: "Ce qu'Omni fait, et ce qu'Omni ne fait pas.",
    rows: [
      ['Omni met en relation', 'Omni montre où une offre existe et trace la transaction par QR.'],
      ['Omni n’est pas le vendeur', 'Le vendeur est responsable de ce qu’il publie : prix, disponibilité, légalité du bien.'],
      ['Pas de livraison', 'Omni n’exécute pas la livraison et n’est pas un service de transport.'],
      ['Paiement', 'Le portefeuille rechargeable passe par un prestataire de paiement agréé. Omni n’encaisse pas le prix des biens.'],
      ['Vérifiez avant de conclure', 'La disponibilité n’apparaît qu’une fois confirmée, jamais comme une promesse invérifiée.'],
      ['Usage acceptable', 'Pas de fraude, pas de faux avis, pas de contenu illégal.'],
    ],
    note: 'Version pilote. Les conditions complètes, opposables, sont en cours de finalisation avec un conseil qualifié.',
  },
  {
    id: 'mentions',
    shortLabel: 'Mentions',
    title: 'Mentions légales',
    intro: 'Qui édite Omni, et sur quelles données la carte s’appuie.',
    rows: [
      ['Éditeur', `Omni, pilote à Lomé (Togo). Contact : ${LEGAL_CONTACT}.`],
      ['Hébergement', 'Infrastructure d’hébergement cloud, base de données et authentification.'],
      ['Carte', '© OpenStreetMap contributors, données sous licence ouverte (ODbL).'],
      ['Signalement', `Pour signaler un contenu ou un problème : ${LEGAL_CONTACT}.`],
    ],
  },
  {
    id: 'supprimer',
    shortLabel: 'Vos données',
    title: 'Vos données : accès, correction, suppression',
    intro: 'Vous gardez la main sur vos données personnelles.',
    rows: [
      ['Accès et correction', 'Vos informations de compte sont visibles et modifiables depuis Compte.'],
      ['Suppression', `Vous pouvez demander la suppression de votre compte et de vos données en écrivant à ${LEGAL_CONTACT} depuis votre adresse de compte.`],
      ['Ce qui est conservé', 'Les enregistrements de transactions sont conservés le temps requis par les obligations légales et comptables, puis supprimés.'],
    ],
    note: 'La suppression automatisée depuis l’application est en cours de finalisation. En attendant, votre demande est traitée via le contact ci-dessus.',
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

      <div className="legal-pilot-banner" role="note">
        <ShieldCheck size={16} aria-hidden="true" />
        <p><b>Information transparente (pilote) :</b> ce document décrit ce qu’Omni collecte, pourquoi et comment exercer vos droits sans frais ni compte obligatoire.</p>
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
