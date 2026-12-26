import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Compass,
  Download,
  Film,
  QrCode,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  Store,
  X,
} from 'lucide-react';
import { getPublicStats } from './api';
import { FREE_OFFER_LIMIT, COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO } from '../domain/invariants';
import { DUAL_INDEX_DEFINITION } from '../domain/omni-core-rules';
import { trapDrawerFocus } from './ui-helpers';
import { HowItWorksBody } from './HowItWorksV13';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';

const OmniThreeScene = lazy(() =>
  import('./OmniThreeScene').then((m) => ({ default: m.OmniThreeScene })),
);

const APK_DOWNLOAD_URL =
  'https://github.com/am-n-ra/lome-local-connect/releases/download/android-1.0.1/omni-1.0.1.apk';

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
  /** Optionnel : ouvre la vitrine vidéo de présentation. */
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

export function WelcomeV13({
  firstName,
  onChooseRole,
  onTrySearch,
  onOpenPlans,
  onOpenDemo,
  onShare,
  onExplore,
  onPublish,
  onClose,
}: WelcomeV13Props) {
  const [count, setCount] = useState<number | null>(null);
  const [step, setStep] = useState<WelcomeStep>(1);
  const [role, setRole] = useState<WelcomeRole | null>(null);
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const [showVideo, setShowVideo] = useState(false);
  const [simSilent, setSimSilent] = useState(false);
  const [simDiscount, setSimDiscount] = useState(15);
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
    : (en ? 'Find it right now. Stop calling around.' : 'Trouvez maintenant, sans appeler dix vendeurs.');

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
    <section
      className="sheet h-full welcome-sheet welcome-fullscreen festive-sheet"
      data-sheet="welcome"
      role="dialog"
      aria-modal="true"
      aria-label={en ? 'Welcome to Omni' : 'Bienvenue sur Omni'}
      onKeyDown={trapDrawerFocus}
    >
      <SheetSnowStrip />
      <div className="welcome-fs-shell">
        <div className="sheet-head welcome-fs-head">
          <div className="welcome-head-brand">
            <FestiveOmniLogo size={34} />
            <div>
              <div className="eyebrow">
                {en ? `Interactive tour · step ${step} of 5` : `Découverte interactive · étape ${step} sur 5`}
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
          <div className="welcome-fs-grid">
            <div className="welcome-3d-stage welcome-3d-hero" aria-label={en ? 'Omni 3D logo and globe' : 'Logo 3D et globe Omni'}>
              <Suspense fallback={<div className="festive-home-loading" role="status">{en ? 'Loading 3D scene…' : 'Chargement de la scène 3D…'}</div>}>
                <OmniThreeScene initialPreset="eye_pin" />
              </Suspense>
            </div>
            <div className="welcome-body">
              <div className="welcome-pitch-head">
                <h3>
                  {en
                    ? 'Stop relying on word-of-mouth to buy or order locally.'
                    : 'Fini le bouche-à-oreille et les appels à dix vendeurs.'}
                </h3>
                <p className="guide-note">
                  {en
                    ? DUAL_INDEX_DEFINITION.en.summary
                    : 'En une recherche, voyez qui a réellement ce que vous voulez, à quel prix et à quelle distance maintenant, en retrait ou en livraison.'}
                </p>
              </div>
              <div className="welcome-pillar-list">
                <div className="welcome-pillar">
                  <Search size={15} />
                  <div>
                    <b>{en ? 'Right price, right distance, right now' : 'Le bon prix, la bonne distance, à l’instant T'}</b>
                    <span>{en ? 'Physical shops, services, second-hand items and online sites in one map.' : 'Boutiques, services, seconde main et sites web réunis sur une seule carte.'}</span>
                  </div>
                </div>
                <div className="welcome-pillar">
                  <ShieldCheck size={15} />
                  <div>
                    <b>{en ? 'Live confirmation before you go or order' : 'Confirmation réelle avant de partir ou commander'}</b>
                    <span>{en ? 'No reply? Omni warns you clearly so you never waste a trip.' : 'Si un vendeur reste silencieux, Omni vous prévient avant tout déplacement.'}</span>
                  </div>
                </div>
                <div className="welcome-pillar">
                  <QrCode size={15} />
                  <div>
                    <b>{en ? 'Every QR order locks price & savings' : 'Chaque code QR fige le prix et vos avantages'}</b>
                    <span>{en ? 'Exclusive Omni benefits, pickup or delivery, zero hidden fees.' : 'Des avantages exclusifs débloqués via votre code Omni, sans frais cachés.'}</span>
                  </div>
                </div>
              </div>
              <div className="welcome-stat-row">
                <span>{en ? 'Known places on Omni' : 'Lieux référencés sur Omni'}</span>
                <strong className="status ink tabular">{count === null ? (en ? 'Loading…' : 'Chargement…') : count}</strong>
              </div>
              <div className="welcome-actions">
                <button className="btn" type="button" onClick={() => setStep(2)}>
                  {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
                </button>
                <button className="btn ghost sm" type="button" onClick={() => { setShowVideo(true); setStep(3); }}>
                  <Film size={14} /> {en ? 'Watch 3D presentation' : 'Voir le mini-film 3D'}
                </button>
                <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="welcome-body welcome-centered">
            <div className="welcome-pitch-head">
              <h3>{en ? 'One account buys by default and sells when you want.' : 'Un seul compte pour acheter dès aujourd’hui et vendre quand vous voulez.'}</h3>
              <p className="welcome-lead">
                {en
                  ? 'Every Omni account can search, compare and order immediately. Merchant tools unlock on the very same profile.'
                  : 'Tout compte achète, compare et commande par défaut. Vous activez la vente ou vos services sur le même profil, sans second compte.'}
              </p>
            </div>
            <div className="welcome-role-grid">
              <button className="welcome-role-card" type="button" onClick={() => chooseRole('buyer')}>
                <span className="welcome-role-icon" aria-hidden="true"><Search size={18} /></span>
                <span className="welcome-role-copy">
                  <strong>{en ? 'I want to buy or order' : 'Je cherche ou commande'}</strong>
                  <small>{en ? 'Find verified stock near you, lock your price and avoid wasted calls.' : 'Trouvez le stock réel autour de vous, figez le prix et évitez les appels inutiles.'}</small>
                </span>
                <ArrowRight size={16} />
              </button>
              <button className="welcome-role-card" type="button" onClick={() => chooseRole('seller')}>
                <span className="welcome-role-icon" aria-hidden="true"><Store size={18} /></span>
                <span className="welcome-role-copy">
                  <strong>{en ? 'I sell or offer a service' : 'Je vends ou propose un service'}</strong>
                  <small>{en ? 'Publish drafts freely, get found by nearby buyers and track every QR sale.' : 'Publiez vos offres, attirez des acheteurs prêts à acheter et suivez chaque vente QR.'}</small>
                </span>
                <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="welcome-body welcome-centered">
            <div className="welcome-pitch-head">
              <h3>{en ? 'See how Omni saves time before you move.' : 'Voyez comment Omni vous évite les déplacements à vide.'}</h3>
              <p className="tiny muted">{en ? 'Test the live silence alert or watch the 15s 3D teaser.' : 'Testez le signal en direct ou lancez le mini-film de présentation.'}</p>
            </div>
            <div className="guide-card mb-8">
              <div className="inline-row-between">
                <div className="eyebrow">{en ? 'Live preview' : 'Démonstration'}</div>
                <button type="button" className="chip" onClick={() => setShowVideo((v) => !v)}>
                  <Film size={12} /> {showVideo ? (en ? 'Hide video' : 'Masquer') : (en ? 'Play 15s teaser' : 'Aperçu 15 s')}
                </button>
              </div>
              {showVideo && (
                <div className="mt-6">
                  <video
                    key={en ? 'teaser-en' : 'teaser-fr'}
                    src={en ? '/demo/omni-teaser-15s-en.mp4' : '/demo/omni-teaser-15s.mp4'}
                    poster={en ? '/demo/omni-teaser-poster-en.jpg' : '/demo/omni-teaser-poster.jpg'}
                    controls
                    playsInline
                    preload="metadata"
                    className="welcome-video"
                  >
                    <track
                      kind="captions"
                      src={en ? '/demo/omni-teaser-15s.en.vtt' : '/demo/omni-teaser-15s.fr.vtt'}
                      srcLang={en ? 'en' : 'fr'}
                      label={en ? 'English' : 'Français'}
                    />
                  </video>
                </div>
              )}
              <div className="mt-8">
                <div className="inline-row-between">
                  <span className="tiny">
                    {en ? 'Check seller responsiveness:' : 'État de réponse d’un vendeur :'}
                  </span>
                  <button
                    type="button"
                    className={`chip${simSilent ? ' active' : ''}`}
                    aria-pressed={simSilent}
                    onClick={() => setSimSilent((s) => !s)}
                  >
                    <span className="dot" />
                    {simSilent ? (en ? 'No reply yet' : 'Sans réponse') : (en ? 'Confirmed live' : 'Confirmé en direct')}
                  </button>
                </div>
                <p className="tiny muted mt-4" role="status">
                  {simSilent
                    ? (en
                      ? 'Omni warns you before you leave or pay: pick another ready seller in one tap.'
                      : 'Omni vous alerte avant tout déplacement : choisissez un autre vendeur prêt en un geste.')
                    : (en
                      ? 'Confirmed live: your price and quantity are locked with your QR code.'
                      : 'Confirmé en direct : votre prix et votre quantité sont verrouillés par votre code QR.')}
                </p>
              </div>
            </div>

            <HowItWorksBody />

            <div className="welcome-actions">
              <button className="btn" type="button" onClick={() => setStep(4)}>
                {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
              </button>
              {onOpenDemo && (
                <button className="btn ghost sm" type="button" onClick={onOpenDemo}>
                  <Film size={14} /> {en ? 'Open full presentation' : 'Ouvrir la présentation complète'}
                </button>
              )}
              <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
            </div>
          </div>
        )}

        {step === 4 && role !== 'seller' && (
          <div className="welcome-body welcome-centered">
            <div className="welcome-pitch-head">
              <h3>{en ? 'Test a real search right now.' : 'Testez une vraie recherche autour de vous.'}</h3>
              <p className="guide-copy">
                {en
                  ? 'Pick a need below: the map frames matching shops and online offers immediately.'
                  : 'Choisissez un besoin : la carte cadre immédiatement les boutiques et offres en ligne correspondantes.'}
              </p>
            </div>
            <div className="guide-card">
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
              <button className="btn" type="button" onClick={() => setStep(5)}>
                Découvrir les plans &amp; l’app mobile <ArrowRight size={15} />
              </button>
              <button className="btn ghost" type="button" onClick={onExplore}>
                <Compass size={15} /> Explorer la carte maintenant
              </button>
            </div>
          </div>
        )}

        {step === 4 && role === 'seller' && (
          <div className="welcome-body welcome-centered">
            <div className="welcome-pitch-head">
              <h3>{en ? 'Turn local searches into QR-traced sales.' : 'Transformez les recherches locales en ventes tracées par QR.'}</h3>
              <p className="tiny muted">
                {en
                  ? 'Set your own Omni advantage per offer. Drafts stay private until your place is verified.'
                  : 'Vous fixez librement votre avantage Omni sur chaque offre. Vos brouillons restent privés jusqu’à la vérification.'}
              </p>
            </div>
            <div className="guide-card">
              <div className="inline-row-between">
                <label htmlFor="welcome-discount-slider" className="tiny">
                  {en ? 'Offer advantage' : 'Avantage testé'} : <b>{simDiscount === 100 ? (en ? 'Zero-cost gift (100%)' : 'Don gratuit (100 %)') : `−${simDiscount} %`}</b>
                </label>
                <b className="tabular">{simPriceNet === 0 ? 'Gratuit' : `${simPriceNet.toLocaleString('fr-FR')} F`}</b>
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
              <div className="welcome-pillar-list mt-6">
                <div className="welcome-pillar">
                  <Check size={15} />
                  <div>
                    <b>{FREE_OFFER_LIMIT} {en ? 'free offers to start' : 'offres gratuites pour démarrer'}</b>
                    <span>{en ? 'No hidden commission on cash or Mobile Money.' : 'Aucune commission cachée sur vos ventes en espèces ou Mobile Money.'}</span>
                  </div>
                </div>
                <div className="welcome-pillar">
                  <QrCode size={15} />
                  <div>
                    <b>{en ? 'QR proof on every sale' : 'Preuve QR à chaque transaction'}</b>
                    <span>{en ? 'Every validated sale strengthens your visibility and unlocks targeted ads.' : 'Chaque vente validée renforce votre visibilité et alimente vos campagnes ciblées.'}</span>
                  </div>
                </div>
              </div>
            </div>
            <div className="welcome-actions">
              <button className="btn" type="button" onClick={() => setStep(5)}>
                Voir les plans &amp; l’app mobile <ArrowRight size={15} />
              </button>
              <button className="btn ghost" type="button" onClick={onPublish}>
                <Store size={15} /> Publier ce que je vends
              </button>
              <button className="btn ghost" type="button" onClick={onExplore}>
                <Compass size={15} /> Explorer la carte
              </button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="welcome-body welcome-centered">
            <div className="welcome-pitch-head">
              <h3>{en ? 'Start free today. Install Omni on your phone.' : 'Commencez gratuitement. Emportez Omni sur votre téléphone.'}</h3>
              <p className="tiny muted">
                {en
                  ? 'Pro and Pro+ are optional and unlock more power whenever you need it.'
                  : 'Les formules Pro et Pro+ sont optionnelles : la carte et la recherche restent accessibles gratuitement.'}
              </p>
            </div>

            <div className="welcome-plan-grid">
              <div className="welcome-plan-card">
                <div className="eyebrow">Gratuit</div>
                <b>{en ? 'Everything to start' : 'L’essentiel sans frais'}</b>
                <p>
                  {role === 'seller'
                    ? `${FREE_OFFER_LIMIT} offres actives, vérifications directes et premiers outils vendeur.`
                    : `Recherche libre, favoris, ${COMPARE_QUOTA_FREE} comparaisons et annonces clairement étiquetées.`}
                </p>
              </div>
              <div className="welcome-plan-card pro">
                <div className="eyebrow">{role === 'seller' ? 'Pro Vendeur' : 'Pro & Pro+ Acheteur'}</div>
                <b>{role === 'seller' ? 'Automatiser & sponsoriser' : 'Zéro pub ou ciblée selon vous'}</b>
                <p>
                  {role === 'seller'
                    ? 'Offres illimitées, fraîcheur automatique, crédits publicitaires géociblés et analyses complètes.'
                    : `${COMPARE_QUOTA_PRO} comparaisons, 100 demandes groupées et mode Pro+ sans publicité (ou uniquement vos centres d’intérêt).`}
                </p>
              </div>
            </div>

            <div className="welcome-install-card">
              <div className="welcome-install-head">
                <Smartphone size={16} aria-hidden="true" />
                <b>{en ? 'Install Omni mobile' : 'Installer l’application mobile'}</b>
              </div>
              <div className="welcome-install-grid">
                <div className="welcome-install-col">
                  <strong>Android (APK direct)</strong>
                  <p className="tiny muted">Version 1.0.1 prête à installer dès maintenant.</p>
                  <a
                    className="btn sm no-decor mt-6"
                    href={APK_DOWNLOAD_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Download size={14} /> Télécharger l’APK Android
                  </a>
                </div>
                <div className="welcome-install-col">
                  <strong>iPhone (Safari PWA)</strong>
                  <ol className="welcome-pwa-steps tiny muted">
                    <li>Ouvrez Omni dans Safari.</li>
                    <li>Touchez <b>Partager</b> puis <b>Sur l’écran d’accueil</b>.</li>
                    <li>Confirmez pour l’ouvrir en plein écran.</li>
                  </ol>
                </div>
              </div>
              <p className="tiny muted mt-6">Bientôt disponible sur App Store &amp; Google Play.</p>
            </div>

            <div className="welcome-actions">
              <button className="btn" type="button" onClick={onOpenPlans}>Comparer les plans</button>
              <button className="btn ghost" type="button" disabled={sharing} onClick={() => void share()}>
                <Share2 size={14} /> {sharing ? (en ? 'Sharing…' : 'Partage…') : 'Partager Omni'}
              </button>
              {shareNotice && <p className="guide-note" role="status">{shareNotice}</p>}
              <button className="btn ghost" type="button" onClick={onClose}>{en ? 'Enter the map' : 'Accéder à la carte'}</button>
              <p className="welcome-skip">{en ? 'Nothing is forced: everything stays usable without Pro.' : 'Rien n’est imposé : tout reste accessible sans Pro.'}</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
