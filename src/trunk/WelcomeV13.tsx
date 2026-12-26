import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowRight, Check, Compass, Film, QrCode, Search, Share2, ShieldCheck, Store, X } from 'lucide-react';
import { getPublicStats } from './api';
import { FREE_OFFER_LIMIT, COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO } from '../domain/invariants';
import { trapDrawerFocus } from './ui-helpers';
import { HowItWorksBody } from './HowItWorksV13';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';

const OmniChristmasCanvas = lazy(() =>
  import('../omni2027/OmniChristmasCanvas').then((m) => ({ default: m.OmniChristmasCanvas })),
);

type WelcomeStep = 1 | 2 | 3 | 4 | 5;
export type WelcomeRole = 'buyer' | 'seller';

type WelcomeV13Props = {
  /** Le prénom saisi à la création, s'il y en a un. */
  firstName?: string | null;
  /** Étape 2 : l'utilisateur choisit son rôle (vrai routage côté app). */
  onChooseRole: (role: WelcomeRole) => void;
  /** Étape 4 (acheteur) : lance une VRAIE recherche avec l'exemple choisi. */
  onTrySearch: (query: string) => void;
  /** Étape 5 : ouvre la sheet Plans (comparatif complet). */
  onOpenPlans: () => void;
  /** Optionnel : ouvre la vitrine 3D & vidéos de démo. */
  onOpenDemo?: () => void;
  /** Étape 5 : partage Omni (URL + nom, zéro PII) ; renvoie le message à afficher. */
  onShare: () => Promise<string | null>;
  /** « Explorer la carte » : ferme l'accueil et laisse la carte. */
  onExplore: () => void;
  /** « Publier ce que je vends » : ouvre l'espace vendeur. */
  onPublish: () => void;
  /** Fermer sans choisir (retour au menu). */
  onClose: () => void;
};

/** Exemples honnêtes : ils lancent une vraie recherche, vide possible inclus. */
export const WELCOME_SEARCH_EXAMPLES = ['pain', 'moto', 'téléphone'] as const;

export function WelcomeV13({ firstName, onChooseRole, onTrySearch, onOpenPlans, onOpenDemo, onShare, onExplore, onPublish, onClose }: WelcomeV13Props) {
  const [count, setCount] = useState<number | null>(null);
  const [step, setStep] = useState<WelcomeStep>(1);
  const [role, setRole] = useState<WelcomeRole | null>(null);
  const [sharing, setSharing] = useState(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const result = await getPublicStats();
        if (live && result.ok && result.data) setCount(result.data.facilities);
      } catch {
        /* hors-ligne : le compteur reste discret */
      }
    })();
    return () => { live = false; };
  }, []);

  const hello = firstName && firstName.trim() !== '' ? `Bienvenue, ${firstName.trim()}.` : 'Bienvenue sur Omni.';

  const chooseRole = (next: WelcomeRole) => {
    setRole(next);
    onChooseRole(next);
    setStep(3);
  };

  const share = async () => {
    if (sharing) return;
    setSharing(true);
    setShareNotice(null);
    try {
      const message = await onShare();
      if (message) setShareNotice(message);
    } finally {
      setSharing(false);
    }
  };

  return (
    <section className="sheet h-mid welcome-sheet festive-sheet" data-sheet="welcome" role="dialog" aria-modal="false" aria-label="Bienvenue" onKeyDown={trapDrawerFocus}>
      <SheetSnowStrip />
      <div className="handle" />
      <div className="sheet-head">
        <div className="welcome-head-brand">
          <FestiveOmniLogo size={32} />
          <div>
            <div className="eyebrow">Découvrir Omni · étape {step} sur 5</div>
            <h2>{hello}</h2>
          </div>
        </div>
        <button className="iconbtn" type="button" aria-label="Fermer" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="onboard-dots" aria-hidden="true">
        {([1, 2, 3, 4, 5] as const).map((dot) => (
          <span key={dot} className={`onboard-dot${dot === step ? ' active' : dot < step ? ' done' : ''}`} />
        ))}
      </div>

      {step === 1 && (
        <div className="welcome-body">
          <div className="welcome-hero">
            <div className="welcome-3d-stage" aria-label="Vue 3D Omni">
              <Suspense fallback={<div className="festive-home-loading" role="status">Chargement…</div>}>
                <OmniChristmasCanvas preset="christmas_hub" festiveLevel="full" />
              </Suspense>
            </div>
            <div className="welcome-hero-head">
              <div>
                <div className="holiday-pill-badge mb-4">Joyeux Noël &amp; belles fêtes</div>
                <b className="welcome-hero-title">Omni, votre regard sur les offres disponibles.</b>
                <p className="guide-note">Explorez ce qui est disponible près de vous, faites confirmer la quantité, commandez en retrait ou en livraison et profitez des remises de fin d’année.</p>
              </div>
            </div>
            <div className="welcome-pillar-list">
              <div className="welcome-pillar">
                <Search size={15} />
                <div>
                  <b>Repérez les offres disponibles près de vous</b>
                  <span>Cadeaux, repas de fête, pièces auto, téléphone ou service à quelques rues.</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <ShieldCheck size={15} />
                <div>
                  <b>Vérifiez avant de commander ou de vous déplacer</b>
                  <span>La boutique confirme la quantité réelle et la disponibilité en direct.</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <QrCode size={15} />
                <div>
                  <b>Commandez et profitez des remises des fêtes</b>
                  <span>En retrait ou en livraison, votre code Omni suit la commande et applique la remise du vendeur (sans plafond, même jusqu’à −90 %).</span>
                </div>
              </div>
            </div>
            <div className="welcome-stat-row">
              <span>Lieux connus d’Omni</span>
              <strong className="status ink">{count === null ? 'Chargement…' : count}</strong>
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={() => setStep(2)}>
              Continuer <ArrowRight size={15} />
            </button>
            {onOpenDemo && (
              <button className="btn ghost sm" type="button" onClick={onOpenDemo}>
                <Film size={14} /> Regarder la vidéo
              </button>
            )}
            <p className="welcome-skip">Vous pouvez passer : la carte reste disponible.</p>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="welcome-body">
          <p className="welcome-lead">Comment utilisez-vous Omni aujourd’hui ? Votre même compte permet de passer librement d’un rôle à l’autre.</p>
          <div className="welcome-role-grid">
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('buyer')}>
              <span className="welcome-role-icon" aria-hidden="true"><Search size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je cherche autour de moi</strong>
                <small>Rechercher, comparer plusieurs vendeurs, discuter en direct et payer au prix Omni.</small>
              </span>
              <ArrowRight size={16} />
            </button>
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('seller')}>
              <span className="welcome-role-icon" aria-hidden="true"><Store size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je propose quelque chose</strong>
                <small>Revendiquer un lieu existant, publier vos offres et recevoir des acheteurs déjà prêts.</small>
              </span>
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="welcome-body">
          <HowItWorksBody />
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={() => setStep(4)}>
              Continuer <ArrowRight size={15} />
            </button>
            <p className="welcome-skip">Vous pouvez passer : la carte reste disponible.</p>
          </div>
        </div>
      )}

      {step === 4 && role === 'buyer' && (
        <div className="welcome-body">
          <div className="guide-card">
            <div className="eyebrow">Essayez en direct</div>
            <p className="guide-copy">
              Choisissez un besoin concret : le globe zoome sur les lieux correspondants près de vous.
            </p>
            <div className="welcome-examples">
              {WELCOME_SEARCH_EXAMPLES.map((example) => (
                <span
                  key={example}
                  className="chip"
                  role="button"
                  tabIndex={0}
                  onClick={() => onTrySearch(example)}
                  onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') onTrySearch(example); }}
                >
                  <span className="dot" />{example}
                </span>
              ))}
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={onExplore}>
              <Compass size={15} /> Plutôt explorer librement
            </button>
            <button className="btn ghost" type="button" onClick={() => setStep(5)}>Voir les plans</button>
          </div>
        </div>
      )}

      {step === 4 && role === 'seller' && (
        <div className="welcome-body">
          <div className="guide-card">
            <div className="eyebrow">Votre vitrine locale en 2 minutes</div>
            <div className="welcome-pillar-list mt-4">
              <div className="welcome-pillar">
                <Check size={15} />
                <div>
                  <b>{FREE_OFFER_LIMIT} offres gratuites pour démarrer</b>
                  <span>Sans commission cachée sur vos ventes en espèces ou Mobile Money.</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <QrCode size={15} />
                <div>
                  <b>Preuve par QR à chaque vente</b>
                  <span>Chaque remise validée renforce votre badge de confiance sur la carte.</span>
                </div>
              </div>
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={onPublish}>
              <Store size={15} /> Publier ce que je vends
            </button>
            <button className="btn ghost" type="button" onClick={onExplore}>Explorer la carte</button>
            <button className="btn ghost" type="button" onClick={() => setStep(5)}>Voir les plans</button>
          </div>
        </div>
      )}

      {step === 5 && (
        <div className="welcome-body">
          <div className="welcome-plan-grid">
            <div className="welcome-plan-card">
              <div className="eyebrow">Gratuit</div>
              <b>Pour démarrer</b>
              <p>
                {role === 'seller'
                  ? `Gratuit pour commencer : ${FREE_OFFER_LIMIT} offres, vérifications manuelles, bonus confiance après 3 ventes.`
                  : `Gratuit pour commencer : recherche, favoris, ${COMPARE_QUOTA_FREE} comparaisons et vérifications manuelles.`}
              </p>
            </div>
            <div className="welcome-plan-card pro">
              <div className="eyebrow">Pro</div>
              <b>Pour aller plus vite</b>
              <p>
                {role === 'seller'
                  ? 'Offres illimitées, disponibilité automatique en direct, statistiques et mise en avant de quartier.'
                  : `${COMPARE_QUOTA_PRO} comparaisons simultanées et 100 demandes groupées par mois pour trouver vite.`}
              </p>
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={onOpenPlans}>Comparer les plans</button>
            <button className="btn ghost" type="button" disabled={sharing} onClick={() => void share()}>
              <Share2 size={14} /> {sharing ? 'Partage…' : 'Partager Omni'}
            </button>
            {shareNotice && <p className="guide-note" role="status">{shareNotice}</p>}
            <button className="btn ghost" type="button" onClick={onClose}>Terminer</button>
            <p className="welcome-skip">Rien n’est imposé : tout reste accessible sans Pro.</p>
          </div>
        </div>
      )}
    </section>
  );
}
