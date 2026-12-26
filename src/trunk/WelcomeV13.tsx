import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowRight, Check, Compass, Film, Globe, QrCode, Search, Share2, ShieldCheck, Store, X } from 'lucide-react';
import { getPublicStats } from './api';
import { FREE_OFFER_LIMIT, COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO } from '../domain/invariants';
import { AVAILABILITY_SILENCE_WARNING_MIN, DUAL_INDEX_DEFINITION } from '../domain/omni-core-rules';
import { trapDrawerFocus } from './ui-helpers';
import { HowItWorksBody } from './HowItWorksV13';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';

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
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const [showVideo, setShowVideo] = useState(false);
  const [simSilent, setSimSilent] = useState(false);
  const [simDiscount, setSimDiscount] = useState(20);
  const [sharing, setSharing] = useState(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const en = locale === 'en';

  const switchLocale = (next: AppLocale) => {
    setLocale(next);
    persistLocale(next);
  };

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

  const trimmedName = firstName?.trim() ?? '';
  const hello = trimmedName
    ? (en ? `Welcome, ${trimmedName}.` : `Bienvenue, ${trimmedName}.`)
    : (en ? 'Welcome to Omni.' : 'Bienvenue sur Omni.');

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

  const simPriceRef = 10000;
  const simPriceNet = simPriceRef - Math.floor((simPriceRef * simDiscount) / 100);

  return (
    <section className="sheet h-mid welcome-sheet festive-sheet" data-sheet="welcome" role="dialog" aria-modal="false" aria-label={en ? 'Welcome' : 'Bienvenue'} onKeyDown={trapDrawerFocus}>
      <SheetSnowStrip />
      <div className="handle" />
      <div className="sheet-head">
        <div className="welcome-head-brand">
          <FestiveOmniLogo size={32} />
          <div>
            <div className="eyebrow">
              {en ? `Discover Omni · step ${step} of 5` : `Découvrir Omni · étape ${step} sur 5`}
            </div>
            <h2>{hello}</h2>
          </div>
        </div>
        <div className="inline-row-gap">
          <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
            <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
            <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
          </div>
          <button className="iconbtn" type="button" aria-label="Fermer" onClick={onClose}><X size={16} /></button>
        </div>
      </div>
      <div className="onboard-dots" aria-hidden="true">
        {([1, 2, 3, 4, 5] as const).map((dot) => (
          <span key={dot} className={`onboard-dot${dot === step ? ' active' : dot < step ? ' done' : ''}`} />
        ))}
      </div>

      {step === 1 && (
        <div className="welcome-body">
          <div className="welcome-hero">
            <div className="welcome-3d-stage" aria-label={en ? 'Omni 3D view' : 'Vue 3D Omni'}>
              <Suspense fallback={<div className="festive-home-loading" role="status">{en ? 'Loading…' : 'Chargement…'}</div>}>
                <OmniChristmasCanvas preset="christmas_hub" festiveLevel="full" />
              </Suspense>
            </div>
            <div className="welcome-hero-head">
              <div>
                <div className="holiday-pill-badge mb-4">
                  {en ? 'Digital & physical index' : 'Index numérique & carte réelle'}
                </div>
                <b className="welcome-hero-title">
                  {en ? 'Omni, your live view of available offers.' : 'Omni, votre regard sur les offres disponibles.'}
                </b>
                <p className="guide-note">
                  {en ? DUAL_INDEX_DEFINITION.en.summary : DUAL_INDEX_DEFINITION.fr.summary}
                </p>
              </div>
            </div>
            <div className="welcome-pillar-list">
              <div className="welcome-pillar">
                <Search size={15} />
                <div>
                  <b>{en ? 'Search online & nearby in one place' : 'Cherchez en ligne et autour de vous'}</b>
                  <span>{en ? 'Products, services, subscriptions, second-hand items or free donations.' : 'Produits, services, abonnements, seconde main ou dons gratuits.'}</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <ShieldCheck size={15} />
                <div>
                  <b>{en ? `Honest ${AVAILABILITY_SILENCE_WARNING_MIN}-min check before travelling` : `Vérification honnête (${AVAILABILITY_SILENCE_WARNING_MIN} min) avant déplacement`}</b>
                  <span>{en ? 'If a seller does not reply in 5 min, Omni warns you before you go.' : 'Si un vendeur ne répond pas sous 5 min, Omni vous prévient avant de partir.'}</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <QrCode size={15} />
                <div>
                  <b>{en ? 'Order with a single-use Omni code' : 'Commandez avec votre code Omni unique'}</b>
                  <span>{en ? 'Pickup or delivery with discounts from 1% up to 100% free.' : 'Retrait ou livraison avec remise libre dès 1 % jusqu’au don gratuit (100 %).'}</span>
                </div>
              </div>
            </div>
            <div className="welcome-stat-row">
              <span>{en ? 'Known places on Omni' : 'Lieux connus d’Omni'}</span>
              <strong className="status ink">{count === null ? (en ? 'Loading…' : 'Chargement…') : count}</strong>
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={() => setStep(2)}>
              Continuer <ArrowRight size={15} />
            </button>
            <button className="btn ghost sm" type="button" onClick={() => { setShowVideo(true); setStep(3); }}>
              <Film size={14} /> {en ? 'Watch 15s interactive teaser' : 'Aperçu vidéo & test interactif'}
            </button>
            <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="welcome-body">
          <p className="welcome-lead">
            {en
              ? 'Every account is a Buyer by default. You can optionally activate Seller tools anytime on the same account.'
              : 'Tout compte est acheteur par défaut. Vous pouvez activer l’espace vendeur quand vous voulez, sans créer un second compte.'}
          </p>
          <div className="welcome-role-grid">
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('buyer')}>
              <span className="welcome-role-icon" aria-hidden="true"><Search size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je cherche autour de moi</strong>
                <small>{en ? 'Default mode: search, compare offers, check availability and order.' : 'Mode par défaut : rechercher, comparer, vérifier la dispo et commander.'}</small>
              </span>
              <ArrowRight size={16} />
            </button>
            <button className="welcome-role-card" type="button" onClick={() => chooseRole('seller')}>
              <span className="welcome-role-icon" aria-hidden="true"><Store size={18} /></span>
              <span className="welcome-role-copy">
                <strong>Je propose quelque chose</strong>
                <small>{en ? 'Optional: create drafts freely, publish after verification, manage branches.' : 'Optionnel : créez vos brouillons, publiez après vérification, gérez vos branches.'}</small>
              </span>
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="welcome-body">
          <div className="guide-card mb-8">
            <div className="inline-row-between">
              <div className="eyebrow">{en ? 'Interactive preview' : 'Démo interactive'}</div>
              <button type="button" className="chip" onClick={() => setShowVideo((v) => !v)}>
                <Film size={12} /> {showVideo ? (en ? 'Hide video' : 'Masquer la vidéo') : (en ? 'Play 15s video' : 'Voir le teaser 15 s')}
              </button>
            </div>
            {showVideo && (
              <div className="mt-6">
                <video
                  src="/demo/omni-teaser-15s.mp4"
                  poster="/demo/omni-teaser-poster.jpg"
                  controls
                  playsInline
                  preload="metadata"
                  className="welcome-video"
                />
              </div>
            )}
            <div className="mt-8">
              <div className="inline-row-between">
                <span className="tiny">
                  {en ? `Try the ${AVAILABILITY_SILENCE_WARNING_MIN}-min silence guard:` : `Testez la règle des ${AVAILABILITY_SILENCE_WARNING_MIN} min :`}
                </span>
                <button
                  type="button"
                  className={`chip${simSilent ? ' active' : ''}`}
                  aria-pressed={simSilent}
                  onClick={() => setSimSilent((s) => !s)}
                >
                  <span className="dot" />
                  {simSilent ? (en ? 'Seller silent 6 min' : 'Silence 6 min') : (en ? 'Seller active' : 'Vendeur actif')}
                </button>
              </div>
              <p className="tiny muted mt-4" role="status">
                {simSilent
                  ? (en
                    ? 'Omni alert: no reply for 6 min (seems unavailable). Do not walk in without confirmation.'
                    : 'Alerte Omni : sans réponse depuis 6 min (semble indisponible). Évitez de vous déplacer sans confirmation.')
                  : (en
                    ? 'Confirmed recently: safe to reserve or visit now.'
                    : 'Confirmé récemment : vous pouvez réserver ou vous déplacer sereinement.')}
              </p>
            </div>
          </div>

          <HowItWorksBody />

          <div className="welcome-actions">
            <button className="btn" type="button" onClick={() => setStep(4)}>
              Continuer <ArrowRight size={15} />
            </button>
            {onOpenDemo && (
              <button className="btn ghost sm" type="button" onClick={onOpenDemo}>
                <Globe size={14} /> {en ? 'Full showcase' : 'Ouvrir l’aperçu complet'}
              </button>
            )}
            <p className="welcome-skip">Vous pouvez passer : la carte reste disponible.</p>
          </div>
        </div>
      )}

      {step === 4 && role === 'buyer' && (
        <div className="welcome-body">
          <div className="guide-card">
            <div className="eyebrow">{en ? 'Try live search' : 'Essayez en direct'}</div>
            <p className="guide-copy">
              {en
                ? 'Pick a concrete need: the map zooms to matching places or online offers near you.'
                : 'Choisissez un besoin concret : le globe zoome sur les lieux correspondants près de vous.'}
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
            <div className="eyebrow">{en ? 'Interactive offer simulator' : 'Simulateur d’offre interactif'}</div>
            <p className="tiny muted mt-4">
              {en
                ? 'Test your Omni discount (1% minimum up to 100% free donation). Offers stay private as drafts until verified.'
                : 'Testez votre remise Omni (de 1 % jusqu’au don gratuit à 100 %). Vos brouillons restent privés jusqu’à vérification.'}
            </p>
            <div className="mt-8">
              <div className="inline-row-between">
                <label htmlFor="welcome-discount-slider" className="tiny">
                  {en ? 'Discount' : 'Remise'} : <b>{simDiscount === 100 ? (en ? 'Free donation (100%)' : 'Don gratuit (100 %)') : `−${simDiscount} %`}</b>
                </label>
                <b className="tabular">{simPriceNet === 0 ? (en ? 'Free' : 'Gratuit') : `${simPriceNet.toLocaleString('fr-FR')} F`}</b>
              </div>
              <input
                id="welcome-discount-slider"
                type="range"
                min={1}
                max={100}
                value={simDiscount}
                onChange={(e) => setSimDiscount(Number(e.target.value))}
                className="welcome-slider mt-4"
              />
            </div>
            <div className="welcome-pillar-list mt-6">
              <div className="welcome-pillar">
                <Check size={15} />
                <div>
                  <b>{FREE_OFFER_LIMIT} {en ? 'free offers to start' : 'offres gratuites pour démarrer'}</b>
                  <span>{en ? 'No hidden commission on cash or Mobile Money.' : 'Sans commission cachée sur vos ventes en espèces ou Mobile Money.'}</span>
                </div>
              </div>
              <div className="welcome-pillar">
                <QrCode size={15} />
                <div>
                  <b>{en ? 'QR proof on every sale' : 'Preuve par QR à chaque vente'}</b>
                  <span>{en ? 'Each validated handover raises your public trust tier.' : 'Chaque remise validée renforce votre badge de confiance sur la carte.'}</span>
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
              <b>{en ? 'Start with zero risk' : 'Pour démarrer'}</b>
              <p>
                {role === 'seller'
                  ? `Gratuit pour commencer : ${FREE_OFFER_LIMIT} offres, vérifications manuelles, bonus confiance après 3 ventes.`
                  : `Gratuit pour commencer : recherche, favoris, ${COMPARE_QUOTA_FREE} comparaisons et vérifications manuelles.`}
              </p>
            </div>
            <div className="welcome-plan-card pro">
              <div className="eyebrow">Pro</div>
              <b>{en ? 'Automate & grow faster' : 'Automatiser & grandir'}</b>
              <p>
                {role === 'seller'
                  ? (en
                    ? 'Unlimited offers, live stock automation, branch schedules, analytics and local highlight.'
                    : 'Offres illimitées, automatisation de fraîcheur en direct, horaires multi-branches, statistiques et mise en avant.')
                  : `${COMPARE_QUOTA_PRO} comparaisons simultanées et 100 demandes groupées par mois pour trouver vite.`}
              </p>
            </div>
          </div>
          <div className="welcome-actions">
            <button className="btn" type="button" onClick={onOpenPlans}>Comparer les plans</button>
            <button className="btn ghost" type="button" disabled={sharing} onClick={() => void share()}>
              <Share2 size={14} /> {sharing ? (en ? 'Sharing…' : 'Partage…') : 'Partager Omni'}
            </button>
            {shareNotice && <p className="guide-note" role="status">{shareNotice}</p>}
            <button className="btn ghost" type="button" onClick={onClose}>{en ? 'Done' : 'Terminer'}</button>
            <p className="welcome-skip">{en ? 'Nothing is forced: everything stays usable without Pro.' : 'Rien n’est imposé : tout reste accessible sans Pro.'}</p>
          </div>
        </div>
      )}
    </section>
  );
}
