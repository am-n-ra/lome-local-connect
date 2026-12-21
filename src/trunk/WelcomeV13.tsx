import { useEffect, useState } from 'react';
import { ArrowRight, Compass, Globe2, Search, Share2, ShieldCheck, Store, X } from 'lucide-react';
import { getPublicStats } from './api';
import { FREE_OFFER_LIMIT, COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO } from '../domain/invariants';
import { trapDrawerFocus } from './ui-helpers';
import { HowItWorksBody } from './HowItWorksV13';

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

export function WelcomeV13({ firstName, onChooseRole, onTrySearch, onOpenPlans, onShare, onExplore, onPublish, onClose }: WelcomeV13Props) {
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
    <section className="sheet h-mid welcome-sheet" data-sheet="welcome" role="dialog" aria-modal="false" aria-label="Bienvenue" onKeyDown={trapDrawerFocus}>
      <div className="handle" />
      <div className="sheet-head">
        <div>
          <div className="eyebrow">Bienvenue · étape {step} sur 5</div>
          <h2>{hello}</h2>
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
            <div className="welcome-hero-icon" aria-hidden="true"><Globe2 size={20} /></div>
            <p className="welcome-lead">
              Trouvez ce qui existe autour de vous sur le globe, vérifiez si l’offre répond à votre besoin maintenant, puis validez sur place par QR tracé.
            </p>
            <div className="welcome-stat-row">
              <span>Lieux connus d’Omni</span>
              <strong className="status ink">{count === null ? 'Chargement…' : count}</strong>
            </div>
            <p className="guide-note">
              Des milliers de lieux réels sont déjà cartographiés. Chacun peut les revendiquer ou publier une offre réelle.
            </p>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={() => setStep(2)}>
              Continuer <ArrowRight size={15} />
            </button>
            <p className="welcome-skip">Vous pouvez passer : la carte reste disponible.</p>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="welcome-body">
          <p className="welcome-lead">Comment souhaitez-vous démarrer aujourd’hui ? Vous pourrez basculer de rôle à tout moment en haut de la carte.</p>
          <div className="welcome-role-grid">
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('buyer')}>
              <span className="welcome-role-icon" aria-hidden="true"><Search size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je cherche autour de moi</strong>
                <small>Explorer le globe, filtrer commerces, particuliers ou ambulants et vérifier la dispo.</small>
              </span>
              <ArrowRight size={16} />
            </button>
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('seller')}>
              <span className="welcome-role-icon" aria-hidden="true"><Store size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je propose quelque chose</strong>
                <small>Revendiquer un lieu ou publier un produit, service ou objet d’occasion.</small>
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
            <div className="eyebrow">Premier essai sur le globe</div>
            <p className="guide-copy">
              Touchez un mot-clé pour lancer une recherche en direct autour de votre position ou sur la carte :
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
            <div className="eyebrow">Passer à l’action</div>
            <p className="guide-copy">
              Publiez vos premières offres gratuitement. La confiance et la disponibilité en direct suivent dès que vos clients confirment par QR.
            </p>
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
          <div className="guide-card">
            <div className="eyebrow"><ShieldCheck size={12} /> Gratuit pour commencer · Pro évolutif</div>
            <p className="guide-copy">
              {role === 'seller'
                ? `Gratuit pour commencer : ${FREE_OFFER_LIMIT} offres, vérifications manuelles. Pro : offres illimitées, dispo en direct, campagnes.`
                : `Gratuit pour commencer : recherche, favoris, ${COMPARE_QUOTA_FREE} comparaisons. Pro : ${COMPARE_QUOTA_PRO} comparaisons, 100 demandes bulk par mois.`}
            </p>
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
