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
import { IntentProfileCard } from './IntentProfileCard';
import { FestiveOmniLogo, SheetSnowStrip } from './FestiveDecor';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { detectInstallPlatform } from './pwa-install';

const OmniThreeScene = lazy(() =>
  import('./OmniThreeScene').then((m) => ({ default: m.OmniThreeScene })),
);
const OmniStoryboard3D = lazy(() =>
  import('./OmniStoryboard3D').then((m) => ({ default: m.OmniStoryboard3D })),
);

const APK_DOWNLOAD_URL =
  'https://github.com/am-n-ra/lome-local-connect/releases/download/android-1.0.1/omni-1.0.1.apk';
const MEDIA_CACHE_VER = '20261226-sb3d2';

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
  const [showStoryboard, setShowStoryboard] = useState(false);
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
            <FestiveOmniLogo size={32} />
            <div className="welcome-head-copy">
              <div className="eyebrow">
                {en ? `Interactive tour · step ${step} of 5` : `Découverte interactive · étape ${step} sur 5`}
              </div>
              <h2>{hello}</h2>
            </div>
          </div>
          <div className="inline-row-gap">
            <button
              type="button"
              className={showStoryboard ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'}
              aria-pressed={showStoryboard}
              onClick={() => setShowStoryboard((s) => !s)}
            >
              <Film size={13} /> {en ? '3D Storyboard' : 'Storyboard 3D'}
            </button>
            <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
              <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
              <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
            </div>
            <button className="iconbtn" type="button" aria-label="Fermer" onClick={onClose}><X size={16} /></button>
          </div>
        </div>

        {showStoryboard ? (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll">
              <Suspense fallback={<div className="festive-home-loading" role="status">{en ? 'Loading 3D storyboard...' : 'Chargement du storyboard 3D...'}</div>}>
                <OmniStoryboard3D english={en} />
              </Suspense>
            </div>
          </div>
        ) : (
        <>
        <div className="onboard-dots" aria-hidden="true">
          {([1, 2, 3, 4, 5] as const).map((dot) => (
            <span key={dot} className={`onboard-dot${dot === step ? ' active' : dot < step ? ' done' : ''}`} />
          ))}
        </div>

        {step === 1 && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll">
              <div className="welcome-fs-grid">
                <div className="welcome-3d-stage welcome-3d-hero" aria-label={en ? 'Omni 3D logo and globe' : 'Logo 3D et globe Omni'}>
                  <Suspense fallback={<div className="festive-home-loading" role="status">{en ? 'Loading 3D scene…' : 'Chargement de la scène 3D…'}</div>}>
                    <OmniThreeScene initialPreset="eye_pin" />
                  </Suspense>
                </div>
                <div className="welcome-body welcome-step1-body">
                  <div className="welcome-pitch-head">
                    <h3>
                      {en
                        ? 'Stop relying on word-of-mouth to buy or order locally.'
                        : 'Fini le bouche-à-oreille et les appels à dix vendeurs.'}
                    </h3>
                    <p className="guide-note">
                      {en
                        ? `${DUAL_INDEX_DEFINITION.en.summary} No more jumping across Google, TikTok, and random business pages.`
                        : 'Avant Omni, il fallait fouiller Google, TikTok ou des fiches business. En une recherche, voyez qui a réellement ce que vous voulez, au bon prix et à la bonne distance.'}
                    </p>
                  </div>
                  <div className="welcome-pillar-list">
                    <div className="welcome-pillar">
                      <Search size={14} />
                      <div>
                        <b>{en ? 'Right price, right distance, right now' : 'Le bon prix, la bonne distance, à l’instant T'}</b>
                        <span>{en ? 'Physical shops, services, second-hand and websites on one map.' : 'Boutiques, services, seconde main et sites web sur une seule carte.'}</span>
                      </div>
                    </div>
                    <div className="welcome-pillar">
                      <ShieldCheck size={14} />
                      <div>
                        <b>{en ? 'Live confirmation before you move' : 'Confirmation réelle avant de bouger'}</b>
                        <span>{en ? 'No reply? Omni warns you clearly so you never waste a trip.' : 'Si un vendeur reste silencieux, Omni vous prévient avant tout déplacement.'}</span>
                      </div>
                    </div>
                    <div className="welcome-pillar">
                      <QrCode size={14} />
                      <div>
                        <b>{en ? 'Every QR order locks price & savings' : 'Chaque code QR fige prix et avantages'}</b>
                        <span>{en ? 'Exclusive Omni benefits, pickup or delivery, zero hidden fees.' : 'Avantages exclusifs via votre code Omni, sans frais cachés.'}</span>
                      </div>
                    </div>
                  </div>
                  <div className="welcome-stat-row">
                    <span>{en ? 'Known places on Omni' : 'Lieux référencés sur Omni'}</span>
                    <strong className="status ink tabular">{count === null ? (en ? 'Loading…' : 'Chargement…') : count}</strong>
                  </div>
                </div>
              </div>
            </div>
            <div className="welcome-fs-foot">
              <div className="welcome-actions-row">
                <button className="btn" type="button" onClick={() => setStep(2)}>
                  {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
                </button>
                <button className="btn ghost" type="button" onClick={() => { setShowVideo(true); setStep(3); }}>
                  <Film size={14} /> {en ? 'Watch 3D film' : 'Regarder le film 3D'}
                </button>
              </div>
              <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll welcome-step-center">
              <div className="welcome-body welcome-centered">
                <div className="welcome-pitch-head">
                  <h3>{en ? 'One account buys by default and sells when you want.' : 'Un seul compte pour acheter dès aujourd’hui et vendre quand vous voulez.'}</h3>
                  <p className="welcome-lead">
                    {en
                      ? 'Every Omni account can search, compare and order immediately. Merchant tools unlock on the very same profile.'
                      : 'Tout compte achète, compare et commande par défaut. Vous activez la vente ou vos services sur le même profil.'}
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
                      <small>{en ? 'Publish drafts freely, reach nearby buyers and track every QR sale.' : 'Publiez vos offres, attirez des acheteurs prêts à acheter et suivez chaque vente QR.'}</small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            </div>
            <div className="welcome-fs-foot">
              <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll">
              <div className="welcome-step3-grid">
                <div className="welcome-step3-demo">
                  <div className="welcome-pitch-head">
                    <h3>{en ? 'See how Omni saves time before you move.' : 'Voyez comment Omni dépasse la barrière du bouche-à-oreille.'}</h3>
                    <p className="tiny muted">{en ? 'Test the live silence alert or watch the voiced 3D Storyboard.' : 'Testez le signal en direct ou regardez le Storyboard 3D sonorisé avec voix off.'}</p>
                  </div>
                  <div className="guide-card">
                    <div className="inline-row-between">
                      <div className="eyebrow">{en ? 'Omni 3D Film' : 'Film 3D Omni'}</div>
                      <button type="button" className="chip" onClick={() => setShowVideo((v) => !v)}>
                        <Film size={12} /> {showVideo ? (en ? 'Hide video' : 'Masquer') : (en ? 'Watch video' : 'Voir la vidéo')}
                      </button>
                    </div>
                    {showVideo && (
                      <div className="welcome-video-wrap">
                        <video
                          key={`film-3d-${locale}`}
                          src={`/demo/omni-storyboard-3d-${locale}.mp4?v=${MEDIA_CACHE_VER}`}
                          poster={`/demo/omni-storyboard-3d-poster.jpg?v=${MEDIA_CACHE_VER}`}
                          controls
                          playsInline
                          preload="metadata"
                          className="welcome-video"
                        >
                          <track
                            kind="captions"
                            src={`/demo/omni-storyboard-3d-${locale}.vtt?v=${MEDIA_CACHE_VER}`}
                            srcLang={locale}
                            label={en ? 'English' : 'Français'}
                            default
                          />
                        </video>
                        <div className="btnrow mt-6">
                          <a
                            className="btn ghost sm btn-xs-auto no-decor"
                            href={`/demo/omni-storyboard-3d-${locale}.mp4?v=${MEDIA_CACHE_VER}&download=1`}
                            download={en ? 'omni-3d-film-en.mp4' : 'omni-film-3d-fr.mp4'}
                          >
                            <Download size={13} /> {en ? 'Download video (MP4)' : 'Télécharger la vidéo (MP4)'}
                          </a>
                        </div>
                      </div>
                    )}
                    <div className="welcome-sim-box">
                      <div className="inline-row-between">
                        <span className="tiny">
                          {en ? 'Check seller responsiveness:' : 'Réponse du vendeur :'}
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
                  <IntentProfileCard english={en} />
                </div>
                <div className="welcome-guide-pane">
                  <HowItWorksBody />
                </div>
              </div>
            </div>
            <div className="welcome-fs-foot">
              <div className="welcome-actions-row">
                <button className="btn" type="button" onClick={() => setStep(4)}>
                  {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
                </button>
                {onOpenDemo && (
                  <button className="btn ghost" type="button" onClick={onOpenDemo}>
                    <Film size={14} /> {en ? 'Open full screen' : 'Ouvrir en grand'}
                  </button>
                )}
              </div>
              <p className="welcome-skip">{en ? 'You can skip anytime: the map stays open.' : 'Vous pouvez passer : la carte reste disponible.'}</p>
            </div>
          </div>
        )}

        {step === 4 && role !== 'seller' && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll welcome-step-center">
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
              </div>
            </div>
            <div className="welcome-fs-foot">
              <div className="welcome-actions-row">
                <button className="btn" type="button" onClick={() => setStep(5)}>
                  {en ? 'Plans & mobile app' : 'Découvrir les plans & l’app'} <ArrowRight size={15} />
                </button>
                <button className="btn ghost" type="button" onClick={onExplore}>
                  <Compass size={15} /> {en ? 'Explore the map' : 'Explorer la carte maintenant'}
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 4 && role === 'seller' && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll welcome-step-center">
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
                      <Check size={14} />
                      <div>
                        <b>{FREE_OFFER_LIMIT} {en ? 'free offers to start' : 'offres gratuites pour démarrer'}</b>
                        <span>{en ? 'No hidden commission on cash or Mobile Money.' : 'Aucune commission cachée sur vos ventes en espèces ou Mobile Money.'}</span>
                      </div>
                    </div>
                    <div className="welcome-pillar">
                      <QrCode size={14} />
                      <div>
                        <b>{en ? 'QR proof on every sale' : 'Preuve QR à chaque transaction'}</b>
                        <span>{en ? 'Every validated sale strengthens your visibility and unlocks targeted ads.' : 'Chaque vente validée renforce votre visibilité et alimente vos campagnes ciblées.'}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div className="welcome-fs-foot">
              <div className="welcome-actions-row">
                <button className="btn" type="button" onClick={() => setStep(5)}>
                  {en ? 'Plans & mobile app' : 'Voir les plans & l’app'} <ArrowRight size={15} />
                </button>
                <button className="btn ghost" type="button" onClick={onPublish}>
                  <Store size={14} /> Publier ce que je vends
                </button>
                <button className="btn ghost" type="button" onClick={onExplore}>
                  <Compass size={14} /> Explorer la carte
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="welcome-fs-stage">
            <div className="welcome-step-scroll">
              <div className="welcome-pitch-head welcome-step5-head">
                <h3>{en ? 'Start free today. Install Omni on your phone.' : 'Commencez gratuitement. Emportez Omni sur votre téléphone.'}</h3>
                <p className="tiny muted">
                  {en
                    ? 'Pro and Pro+ are optional and unlock more power whenever you need it.'
                    : 'Les formules Pro et Pro+ sont optionnelles : la carte et la recherche restent accessibles gratuitement.'}
                </p>
              </div>

              <div className="welcome-step5-grid">
                <div className="welcome-plan-grid">
                  <div className="welcome-plan-card">
                    <div className="eyebrow">Gratuit</div>
                    <b>{en ? 'Everything to start' : 'L’essentiel sans frais'}</b>
                    <p>
                      {role === 'seller'
                        ? `${FREE_OFFER_LIMIT} offres actives, vérifications directes et premiers outils vendeur.`
                        : `Recherche libre, favoris, ${COMPARE_QUOTA_FREE} comparaisons et annonces étiquetées.`}
                    </p>
                  </div>
                  <div className="welcome-plan-card pro">
                    <div className="eyebrow">{role === 'seller' ? 'Pro Vendeur' : 'Pro & Pro+ Acheteur'}</div>
                    <b>{role === 'seller' ? 'Automatiser & sponsoriser' : 'Zéro pub ou ciblée'}</b>
                    <p>
                      {role === 'seller'
                        ? 'Offres illimitées, fraîcheur auto, crédits publicitaires et analyses complètes.'
                        : `${COMPARE_QUOTA_PRO} comparaisons, 100 demandes groupées et contrôle pub Pro+.`}
                    </p>
                  </div>
                </div>

                <div className="welcome-install-card">
                  {(() => {
                    const detected = detectInstallPlatform(typeof navigator !== 'undefined' ? navigator.userAgent : '');
                    return (
                      <>
                        <div className="welcome-install-head">
                          <Smartphone size={15} aria-hidden="true" />
                          <b>
                            {detected === 'android'
                              ? (en ? 'Download Omni for Android' : 'Application Android détectée')
                              : detected === 'ios-safari'
                                ? (en ? 'Install Omni on iPhone / iPad' : 'iPhone / iPad détecté')
                                : (en ? 'Install Omni (PC & mobile)' : 'Installer Omni sur cet appareil')}
                          </b>
                        </div>
                        <div className="welcome-install-grid">
                          <div className="welcome-install-col">
                            <strong>Android (APK)</strong>
                            <p className="tiny muted">
                              {detected === 'android'
                                ? (en ? 'Recommended for your phone (v1.0.1).' : 'Recommandé pour votre téléphone (v1.0.1).')
                                : (en ? 'v1.0.1 ready to install.' : 'v1.0.1 prête à installer.')}
                            </p>
                            <a
                              className="btn sm no-decor mt-4"
                              href={APK_DOWNLOAD_URL}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Download size={13} /> {detected === 'android' ? (en ? 'Download APK' : 'Télécharger l’APK') : 'APK Android'}
                            </a>
                          </div>
                          <div className="welcome-install-col">
                            <strong>{detected === 'desktop' ? (en ? 'PC (PWA) & iPhone' : 'PC (PWA) & iPhone') : 'iPhone (Safari)'}</strong>
                            <ol className="welcome-pwa-steps tiny muted">
                              {detected === 'desktop' ? (
                                <>
                                  <li>{en ? 'Click Install in the top banner.' : 'Cliquez sur Installer PWA en haut.'}</li>
                                  <li>{en ? 'Or use the browser address-bar icon.' : 'Ou l’icône d’installation du navigateur.'}</li>
                                </>
                              ) : (
                                <>
                                  <li>{en ? 'Open in Safari.' : 'Ouvrez dans Safari.'}</li>
                                  <li><b>{en ? 'Share' : 'Partager'}</b> → <b>{en ? 'Home Screen' : 'Écran d’accueil'}</b>.</li>
                                </>
                              )}
                            </ol>
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            <div className="welcome-fs-foot">
              {shareNotice && <p className="guide-note text-center" role="status">{shareNotice}</p>}
              <div className="welcome-actions-row">
                <button className="btn" type="button" onClick={onOpenPlans}>Comparer les plans</button>
                <button className="btn ghost" type="button" disabled={sharing} onClick={() => void share()}>
                  <Share2 size={14} /> {sharing ? (en ? 'Sharing…' : 'Partage…') : 'Partager Omni'}
                </button>
                <button className="btn ghost" type="button" onClick={onClose}>{en ? 'Enter the map' : 'Accéder à la carte'}</button>
              </div>
              <p className="welcome-skip">{en ? 'Nothing is forced: everything stays usable without Pro.' : 'Rien n’est imposé : tout reste accessible sans Pro.'}</p>
            </div>
          </div>
        )}
        </>
        )}
      </div>
    </section>
  );
}
