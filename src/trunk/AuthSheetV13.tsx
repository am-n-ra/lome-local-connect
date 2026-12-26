import { FormEvent, lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock3,
  Film,
  QrCode,
  Search,
  ShieldCheck,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { authClient, getAuthToken } from '../auth';
import { COMPARE_QUOTA_FREE, COMPARE_QUOTA_PRO, FREE_OFFER_LIMIT } from '../domain/invariants';
import { normalizeTogoPhone, phoneDeclarationLabel } from '../domain/phone';
import { setDeclaredPhone } from './api';
import { authErrorOf, authResultHasSession, sessionUserFromAuthResult, type SessionUser } from './auth-session';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { trapDrawerFocus } from './ui-helpers';
import { OmniLogo } from './OmniLogo';

const FestiveCubicDiorama = lazy(() =>
  import('./FestiveCubicDiorama').then((m) => ({ default: m.FestiveCubicDiorama })),
);

const RESEND_DELAY_SECONDS = 30;
const SIGNUP_INTENT_KEY = 'omni-signup-intent';
const SIGNUP_PREFS_KEY = 'omni-signup-prefs';
export const SIGNUP_SEARCH_KEY = 'omni-signup-search';
const MEDIA_CACHE_VER = '20261226-sb3d2';

export type AuthMode = 'signin' | 'signup';
type SignupStep = 1 | 2 | 3 | 4 | 5;

const INTEREST_OPTIONS = [
  { id: 'local', fr: 'Produits locaux', en: 'Local goods' },
  { id: 'services', fr: 'Services', en: 'Services' },
  { id: 'online', fr: 'Offres & sites en ligne', en: 'Online offers' },
  { id: 'deals', fr: 'Offres vérifiées près de moi', en: 'Verified nearby offers' },
  { id: 'free', fr: 'Dons gratuits (100 %)', en: 'Zero-cost gifts (100%)' },
] as const;

const FIRST_SEARCH_EXAMPLES = [
  { query: 'pain', fr: 'pain', en: 'bread' },
  { query: 'moto', fr: 'moto', en: 'motorbike' },
  { query: 'téléphone', fr: 'téléphone', en: 'phone' },
] as const;

type AuthSheetV13Props = {
  initialMode: AuthMode;
  contextHint?: string | null;
  onAuthenticated: (user: SessionUser, created: boolean) => Promise<void> | void;
  onClose: () => void;
  onOpenLegal: (section: 'confidentialite' | 'conditions' | 'mentions') => void;
};

function isUnverifiedEmail(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const hay = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return hay.includes('verif') || hay.includes('not confirmed') || hay.includes('confirm');
}

function isBadCode(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const hay = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return hay.includes('invalid') || hay.includes('otp') || hay.includes('expired') || hay.includes('incorrect');
}

function isExistingAccount(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const hay = `${error.code ?? ''} ${error.message ?? ''}`.toLowerCase();
  return hay.includes('exist') || hay.includes('already');
}

export function AuthSheetV13({ initialMode, contextHint = null, onAuthenticated, onClose, onOpenLegal }: AuthSheetV13Props) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [step, setStep] = useState<SignupStep>(1);
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const en = locale === 'en';

  const [firstName, setFirstName] = useState('');
  const [intent, setIntent] = useState<'buyer' | 'seller'>('buyer');
  const [prefs, setPrefs] = useState<string[]>(['local', 'deals']);
  const [previewSilent, setPreviewSilent] = useState(false);
  const [selectedSearch, setSelectedSearch] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [consent, setConsent] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [awaitingConfirm, setAwaitingConfirm] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const isSignup = mode === 'signup';
  const nameOk = firstName.trim().length > 0;
  const passwordOk = password.length >= 6;
  const emailOk = email.trim().length > 0;
  const canSubmit = !busy && emailOk && passwordOk && (!isSignup || (nameOk && consent));

  const videoSrc = `/demo/omni-storyboard-3d-${locale}.mp4?v=${MEDIA_CACHE_VER}`;
  const videoPoster = `/demo/omni-storyboard-3d-poster.jpg?v=${MEDIA_CACHE_VER}`;
  const videoVtt = `/demo/omni-storyboard-3d-${locale}.vtt?v=${MEDIA_CACHE_VER}`;

  const switchLocale = (next: AppLocale) => {
    setLocale(next);
    persistLocale(next);
  };

  const togglePref = (id: string) => {
    setPrefs((curr) => (curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]));
  };

  const sendConfirmation = useCallback(async (address: string) => {
    if (!authClient) return;
    setResendIn(RESEND_DELAY_SECONDS);
    try {
      await authClient.emailOtp.sendVerificationOtp({ email: address, type: 'email-verification' });
    } catch {
      /* best-effort */
    }
  }, []);

  useEffect(() => {
    if (!awaitingConfirm || resendIn <= 0) return;
    const id = window.setInterval(() => setResendIn((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(id);
  }, [awaitingConfirm, resendIn]);

  const persistSignupMeta = useCallback(() => {
    try {
      window.localStorage?.setItem(SIGNUP_INTENT_KEY, intent);
      window.localStorage?.setItem(SIGNUP_PREFS_KEY, JSON.stringify(prefs));
      if (selectedSearch) {
        window.localStorage?.setItem(SIGNUP_SEARCH_KEY, selectedSearch);
      } else {
        window.localStorage?.removeItem(SIGNUP_SEARCH_KEY);
      }
      persistLocale(locale);
    } catch {
      /* non-fatal */
    }
  }, [intent, prefs, selectedSearch, locale]);

  const finishAuthenticated = useCallback(async (user: SessionUser, declaredPhone: string, created = false) => {
    if (created) persistSignupMeta();
    if (declaredPhone !== '') {
      try {
        const token = await getAuthToken();
        if (token) await setDeclaredPhone({ token, phone: declaredPhone });
      } catch {
        /* best-effort */
      }
    }
    await onAuthenticated(user, created);
  }, [onAuthenticated, persistSignupMeta]);

  const submit = useCallback(async () => {
    if (busy || !email.trim() || password.length < 6) return;
    if (mode === 'signup' && (!nameOk || !consent)) return;
    const phoneTrimmed = phone.trim();
    if (mode === 'signup' && phoneTrimmed !== '' && normalizeTogoPhone(phoneTrimmed) === null) {
      setError(en ? 'Invalid phone: expected +228 followed by 8 digits (or leave blank).' : 'Numéro invalide : attendu +228 puis 8 chiffres (ou laissez vide).');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!authClient) {
        setError(en ? 'Authentication is not configured in this environment.' : "L'authentification n'est pas configurée dans cet environnement.");
        return;
      }
      if (mode === 'signup') {
        persistSignupMeta();
        const result = await authClient.signUp.email({ email: email.trim(), password, name: firstName.trim() });
        const failure = authErrorOf(result);
        if (failure) {
          if (isExistingAccount(failure)) {
            setMode('signin');
            setError(en ? 'This email already has an account. Enter your password to sign in.' : 'Cet e-mail a déjà un compte. Saisissez votre mot de passe pour vous connecter.');
          } else {
            setError(en ? 'Could not create account. Check your details and try again.' : 'Création impossible. Vérifiez vos informations et réessayez.');
          }
          return;
        }
        const createdUser = sessionUserFromAuthResult(result);
        if (authResultHasSession(result) && createdUser) {
          await finishAuthenticated(createdUser, phoneTrimmed, true);
          return;
        }
        setAwaitingConfirm(email.trim());
        await sendConfirmation(email.trim());
        return;
      } else {
        const result = await authClient.signIn.email({ email: email.trim(), password });
        const failure = authErrorOf(result);
        if (failure) {
          if (isUnverifiedEmail(failure)) {
            setAwaitingConfirm(email.trim());
            await sendConfirmation(email.trim());
          } else {
            setError(en ? 'Sign-in failed. Check your credentials.' : 'Connexion impossible. Vérifiez vos identifiants.');
          }
          return;
        }
        const signedInUser = sessionUserFromAuthResult(result);
        if (signedInUser) {
          await finishAuthenticated(signedInUser, '');
          return;
        }
      }
      const session = await authClient.getSession();
      const user = sessionUserFromAuthResult(session);
      if (user) {
        await finishAuthenticated(user, '');
        return;
      }
      setError(en ? 'Unable to sign in right now. Check your connection and try again.' : 'Connexion impossible pour le moment. Vérifiez votre connexion, puis réessayez.');
    } catch (caught) {
      const failure = authErrorOf(caught);
      if (mode === 'signup' && failure && isExistingAccount(failure)) {
        setMode('signin');
        setError(en ? 'This email already has an account. Enter your password to sign in.' : 'Cet e-mail a déjà un compte. Saisissez votre mot de passe pour vous connecter.');
      } else if (mode === 'signin' && failure && isUnverifiedEmail(failure)) {
        setAwaitingConfirm(email.trim());
        await sendConfirmation(email.trim());
      } else {
        setError(en ? 'Unable to sign in right now. Check your connection and try again.' : 'Connexion impossible pour le moment. Vérifiez votre connexion, puis réessayez.');
      }
    } finally {
      setBusy(false);
    }
  }, [busy, nameOk, consent, email, password, phone, firstName, mode, en, persistSignupMeta, sendConfirmation, finishAuthenticated]);

  const resend = useCallback(async () => {
    if (!awaitingConfirm || resending || resendIn > 0) return;
    setResending(true);
    setNotice(null);
    await sendConfirmation(awaitingConfirm);
    setResending(false);
    setNotice(en ? `New code sent to ${awaitingConfirm}. Check spam too.` : `Nouveau code envoyé à ${awaitingConfirm}. Vérifiez aussi vos indésirables.`);
  }, [awaitingConfirm, resending, resendIn, en, sendConfirmation]);

  const verifyCode = useCallback(async () => {
    const trimmed = code.trim();
    if (!awaitingConfirm || verifying || trimmed.length === 0) return;
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      if (!authClient) { setError(en ? 'Authentication is not configured in this environment.' : "L'authentification n'est pas configurée dans cet environnement."); return; }
      const result = await authClient.emailOtp.verifyEmail({ email: awaitingConfirm, otp: trimmed });
      const failure = authErrorOf(result);
      if (failure) {
        setError(isBadCode(failure)
          ? (en ? 'Invalid or expired code. Check the email or request a new one.' : 'Code incorrect ou expiré. Vérifiez le code reçu, ou demandez-en un nouveau.')
          : (en ? 'Verification failed. Please retry.' : 'La vérification a échoué. Réessayez.'));
        return;
      }
      const verifiedUser = sessionUserFromAuthResult(result);
      if (verifiedUser) { await finishAuthenticated(verifiedUser, phone.trim(), true); return; }
      const session = await authClient.getSession();
      const user = sessionUserFromAuthResult(session);
      if (user) { await finishAuthenticated(user, phone.trim(), true); return; }
      if (password.length >= 6) {
        try {
          const signedIn = await authClient.signIn.email({ email: awaitingConfirm, password });
          const signedInUser = sessionUserFromAuthResult(signedIn);
          if (signedInUser) { await finishAuthenticated(signedInUser, phone.trim(), true); return; }
        } catch {
          /* fall back to manual sign in */
        }
      }
      setNotice(en ? 'Email confirmed. Enter your password to sign in.' : 'Adresse confirmée. Saisissez votre mot de passe pour vous connecter.');
      setAwaitingConfirm(null);
      setMode('signin');
    } catch (caught) {
      const failure = authErrorOf(caught);
      setError(failure && isBadCode(failure)
        ? (en ? 'Invalid or expired code. Check the email or request a new one.' : 'Code incorrect ou expiré. Vérifiez le code reçu, ou demandez-en un nouveau.')
        : (en ? 'Verification failed. Please retry.' : 'La vérification a échoué. Réessayez.'));
    } finally {
      setVerifying(false);
    }
  }, [awaitingConfirm, verifying, code, en, finishAuthenticated, password, phone]);

  return (
    <section
      className={`sheet h-mid auth-sheet${isSignup && !awaitingConfirm ? ' auth-immersive' : ''}`}
      data-sheet="auth"
      role="dialog"
      aria-modal="true"
      aria-label={awaitingConfirm ? (en ? 'Confirm your email' : 'Confirmez votre e-mail') : isSignup ? (en ? 'Create account' : 'Création de compte') : (en ? 'Sign in' : 'Connexion')}
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="auth-head-brand">
          <OmniLogo size={32} />
          <div>
            <div className="eyebrow">
              {awaitingConfirm
                ? (en ? 'Final step' : 'Dernière étape')
                : isSignup
                  ? (en ? `Step ${step} of 5 · Quick onboarding` : `Étape ${step} sur 5 · Découverte guidée`)
                  : (en ? 'Access your space' : 'Accès à votre espace')}
            </div>
            <h1>
              {awaitingConfirm
                ? (en ? 'Confirm your email.' : 'Confirmez votre e-mail.')
                : isSignup
                  ? (step === 1
                    ? (en ? 'Find what actually exists near you.' : 'Trouvez ce qui existe vraiment près de vous.')
                    : step === 2
                      ? (en ? `${firstName.trim()}, meet Omni in 3D.` : `${firstName.trim()}, découvrez Omni en 3D.`)
                      : step === 3
                        ? (en ? 'Shape Omni around your needs.' : 'Adaptez Omni à votre quotidien.')
                        : step === 4
                          ? (en ? 'Start free. Test your first search.' : 'Commencez gratuit. Choisissez votre recherche.')
                          : (en ? 'Secure your account.' : 'Créez votre accès sécurisé.'))
                  : (en ? 'Sign in to continue.' : 'Connectez-vous pour continuer.')}
            </h1>
          </div>
        </div>
        <div className="inline-row-gap">
          <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
            <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
            <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
          </div>
          <button type="button" className="sheet-close" onClick={onClose} aria-label={en ? 'Close' : 'Fermer'}><X size={15} /></button>
        </div>
      </div>

      {awaitingConfirm ? (
        <div className="sheet-stack">
          <p className="sub">
            {en
              ? <>We sent a confirmation <b>code</b> to <b>{awaitingConfirm}</b>. Enter it below to unlock immediate access.</>
              : <>Nous avons envoyé un <b>code</b> de confirmation à <b>{awaitingConfirm}</b>. Saisissez-le pour ouvrir votre accès immédiat.</>}
          </p>
          <div className="auth-steps">
            <div className="auth-step-row"><span className="guide-num">1</span><span>{en ? 'Open the email from Omni' : "Ouvrez l'e-mail envoyé par Omni"}</span></div>
            <div className="auth-step-row"><span className="guide-num">2</span><span>{en ? 'Enter the code below' : 'Saisissez le code ci-dessous'}</span></div>
          </div>
          <div className="cardbox">
            <label className="label mt-0" htmlFor="v13-auth-code">{en ? 'Confirmation code' : 'Code de confirmation'}</label>
            <input
              id="v13-auth-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="field auth-code-input mono-code"
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button className="btn mt-12" type="button" onClick={() => void verifyCode()} disabled={verifying || code.trim().length === 0}>
              {verifying ? (en ? 'Checking…' : 'Vérification…') : (en ? 'Confirm my email' : 'Confirmer mon adresse')}
            </button>
            {error && <p className="form-alert" role="alert">{error}</p>}
            {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
          </div>
          <div className="auth-secondary-actions">
            <p className="tiny muted">{en ? 'Nothing received? Check spam.' : 'Rien reçu ? Vérifiez vos courriers indésirables.'}</p>
            {resendIn > 0 ? (
              <button className="btn ghost sm" type="button" disabled>
                {en ? `Resend code in ${resendIn}s` : `Renvoyer le code dans ${resendIn} s`}
              </button>
            ) : (
              <button className="btn ghost sm" type="button" onClick={() => void resend()} disabled={resending}>
                {resending ? (en ? 'Sending…' : 'Envoi…') : (en ? 'Resend code' : 'Renvoyer le code')}
              </button>
            )}
            <button className="btn ghost sm" type="button" onClick={() => { setAwaitingConfirm(null); setCode(''); setMode('signin'); setError(null); setNotice(null); }}>
              {en ? 'Already confirmed: sign in' : 'Déjà confirmé : me connecter'}
            </button>
          </div>
        </div>
      ) : (
        <div className="sheet-stack">
          {contextHint && (
            <div className="auth-context-banner" role="status">
              <Check size={15} />
              <span>{contextHint}</span>
            </div>
          )}

          {isSignup && (
            <div className="auth-step-progress auth-step-progress-5" aria-label={en ? `Progress: step ${step} of 5` : `Progression : étape ${step} sur 5`}>
              {([1, 2, 3, 4, 5] as const).map((s) => (
                <span key={s} className={`auth-step-bar${s === step ? ' active' : s < step ? ' done' : ''}`} />
              ))}
            </div>
          )}

          {!authClient && (
            <p className="form-alert" role="status">
              {en ? 'Account creation is temporarily unavailable. Try again later.' : 'L’ouverture de compte est momentanément indisponible. Réessayez plus tard.'}
            </p>
          )}

          {isSignup ? (
            <form
              className="auth-flow-frame"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                if (step === 5) void submit();
              }}
            >
              {step === 1 && (
                <div key="auth-step-1" className="auth-dr-split auth-step-anim">
                  <div className="cardbox auth-dr-main">
                    <div className="eyebrow">{en ? 'Before Omni' : 'Avant Omni'}</div>
                    <p className="auth-pain-copy">
                      {en
                        ? 'Searching across Google, TikTok, and business pages wastes time: sellers stay silent, alternatives are hard to find, and even when you find one it is rarely at the right distance or inside your budget.'
                        : 'Avant Omni, il fallait fouiller Google, TikTok ou des fiches business : perte de temps, vendeurs qui ne répondent pas, difficile d’en trouver d’autres, et rarement à la bonne distance ni dans votre budget.'}
                    </p>
                    <p className="tiny muted mt-4">
                      {en
                        ? 'Omni breaks the word-of-mouth barrier and gives you exclusive offers from your favorite suppliers on one living map.'
                        : 'Omni brise la barrière du bouche-à-oreille et vous ouvre des offres inédites chez vos fournisseurs préférés, sur une seule carte.'}
                    </p>
                    <div className="field-group mt-10">
                      <label className="label" htmlFor="v13-auth-firstname">{en ? 'Your first name' : 'Votre prénom'}</label>
                      <input
                        id="v13-auth-firstname"
                        name="firstName"
                        className="field"
                        placeholder={en ? 'e.g. Amina' : 'Ex. Amina'}
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                      />
                    </div>
                    <button
                      className="btn mt-12"
                      type="button"
                      disabled={!nameOk}
                      onClick={() => { setError(null); setStep(2); }}
                    >
                      {en ? 'Watch the 3D tour' : 'Découvrir Omni en 3D'} <ArrowRight size={15} />
                    </button>
                  </div>
                  <div className="auth-dr-visual" aria-hidden="true">
                    <Suspense fallback={<div className="festive-home-loading">{en ? 'Loading 3D scene…' : 'Chargement 3D…'}</div>}>
                      <FestiveCubicDiorama />
                    </Suspense>
                    <span className="auth-dr-caption">
                      <Sparkles size={12} /> {en ? 'One map · Live confirmed stock' : 'Une seule carte · Stock confirmé'}
                    </span>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div key="auth-step-2" className="cardbox auth-step-anim">
                  <div className="inline-row-between">
                    <span className="eyebrow">{en ? 'Single 3D Film' : 'Film 3D officiel'}</span>
                    <span className="status ok">{en ? 'With voiceover' : 'Avec voix off'}</span>
                  </div>
                  <div className="demo-video-frame mt-8">
                    <video
                      key={videoSrc}
                      className="demo-video-el"
                      controls
                      playsInline
                      preload="metadata"
                      poster={videoPoster}
                      src={videoSrc}
                    >
                      <track
                        kind="captions"
                        src={videoVtt}
                        srcLang={locale}
                        label={en ? 'English' : 'Français'}
                        default
                      />
                    </video>
                  </div>
                  <div className="auth-proof-strip mt-8">
                    <div><Search size={13} /> <span>{en ? 'Verified nearby first, then open web' : 'Lieux vérifiés d’abord, puis web'}</span></div>
                    <div><Clock3 size={13} /> <span>{en ? 'Warned early if a seller stays silent' : 'Alerte avant tout déplacement'}</span></div>
                    <div><QrCode size={13} /> <span>{en ? 'Locked price & exclusive Omni offers' : 'Prix figé et offres inédites'}</span></div>
                  </div>
                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => setStep(1)}>
                      <ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}
                    </button>
                    <button className="btn" type="button" onClick={() => setStep(3)}>
                      {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
                    </button>
                  </div>
                  <button className="linkbtn mt-6 auth-skip-link" type="button" onClick={() => setStep(3)}>
                    <Film size={12} /> {en ? 'Skip video for now' : 'Passer la vidéo pour le moment'}
                  </button>
                </div>
              )}

              {step === 3 && (
                <div key="auth-step-3" className="cardbox auth-step-anim">
                  <div className="eyebrow">{en ? 'Your goal' : 'Votre objectif'}</div>
                  <div className="welcome-role-grid mt-6">
                    <button
                      type="button"
                      className={`welcome-role-card${intent === 'buyer' ? ' active' : ''}`}
                      aria-pressed={intent === 'buyer'}
                      onClick={() => setIntent('buyer')}
                    >
                      <span className="welcome-role-icon" aria-hidden="true"><Search size={16} /></span>
                      <span className="welcome-role-copy">
                        <strong>{en ? 'Find & compare offers' : 'Chercher & comparer'}</strong>
                        <small>{en ? 'Places, services & online shops' : 'Lieux, services et sites web'}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`welcome-role-card${intent === 'seller' ? ' active' : ''}`}
                      aria-pressed={intent === 'seller'}
                      onClick={() => setIntent('seller')}
                    >
                      <span className="welcome-role-icon" aria-hidden="true"><Store size={16} /></span>
                      <span className="welcome-role-copy">
                        <strong>{en ? 'Publish what I sell' : 'Proposer mes offres'}</strong>
                        <small>{en ? 'Shop, online service or single item' : 'Boutique, en ligne ou particulier'}</small>
                      </span>
                    </button>
                  </div>

                  <p className="tiny muted mt-10">
                    {en ? 'Pick what matters most to you:' : 'Ce qui vous intéresse en priorité :'}
                  </p>
                  <div className="chips mt-6">
                    {INTEREST_OPTIONS.map((opt) => {
                      const active = prefs.includes(opt.id);
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          className={`chip${active ? ' active' : ''}`}
                          aria-pressed={active}
                          onClick={() => togglePref(opt.id)}
                        >
                          <span className="dot" />{en ? opt.en : opt.fr}
                        </button>
                      );
                    })}
                  </div>

                  <div className="guide-card mt-10">
                    <div className="inline-row-between">
                      <span className="tiny"><Clock3 size={13} /> {en ? 'Live silence alert' : 'Alerte vendeur silencieux'}</span>
                      <button
                        type="button"
                        className={`chip${previewSilent ? ' active' : ''}`}
                        aria-pressed={previewSilent}
                        onClick={() => setPreviewSilent((s) => !s)}
                      >
                        <span className="dot" />{previewSilent ? (en ? 'No reply yet' : 'Sans réponse') : (en ? 'Confirmed live' : 'Vendeur actif')}
                      </button>
                    </div>
                    <p className="tiny muted mt-4">
                      {previewSilent
                        ? (en ? 'Omni alerts you before you leave or pay so you can pick another ready seller.' : 'Sans réponse rapide, Omni vous alerte avant tout déplacement pour choisir une autre offre prête.')
                        : (en ? 'Confirmed live: your price and quantity are locked with your QR code.' : 'Confirmé en direct : prix et stock figés avec votre code QR.')}
                    </p>
                  </div>

                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => setStep(2)}>
                      <ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}
                    </button>
                    <button className="btn" type="button" onClick={() => setStep(4)}>
                      {en ? 'See plans' : 'Voir les plans'} <ArrowRight size={15} />
                    </button>
                  </div>
                </div>
              )}

              {step === 4 && (
                <div key="auth-step-4" className="cardbox auth-step-anim">
                  <div className="eyebrow">{en ? 'Plans & first search' : 'Plans & première recherche'}</div>
                  <p className="tiny muted mt-4">
                    {en
                      ? 'Everything works on Free. Pro is optional whenever you want to automate or compare more.'
                      : 'Tout fonctionne gratuitement. Les formules Pro sont optionnelles et sans blocage.'}
                  </p>
                  <div className="welcome-plan-grid mt-8">
                    <div className="welcome-plan-card">
                      <div className="eyebrow">{en ? 'Free' : 'Gratuit'}</div>
                      <b>{en ? 'Zero cost to start' : 'L’essentiel sans frais'}</b>
                      <p>
                        {intent === 'seller'
                          ? (en ? `${FREE_OFFER_LIMIT} active offers, direct checks and QR proof.` : `${FREE_OFFER_LIMIT} offres actives, vérifications directes et preuve QR.`)
                          : (en ? `Open search, favorites, and ${COMPARE_QUOTA_FREE} comparisons.` : `Recherche libre, favoris et ${COMPARE_QUOTA_FREE} comparaisons.`)}
                      </p>
                    </div>
                    <div className="welcome-plan-card pro">
                      <div className="eyebrow">{intent === 'seller' ? (en ? 'Pro Seller' : 'Pro Vendeur') : (en ? 'Pro & Pro+ Buyer' : 'Pro & Pro+ Acheteur')}</div>
                      <b>{intent === 'seller' ? (en ? 'Automate & promote' : 'Automatiser & promouvoir') : (en ? 'More comparisons' : 'Zéro pub ou ciblée')}</b>
                      <p>
                        {intent === 'seller'
                          ? (en ? 'Unlimited offers, auto-freshness, ad credits and analytics.' : 'Offres illimitées, fraîcheur auto, crédits pub et analyses.')
                          : (en ? `${COMPARE_QUOTA_PRO} comparisons, bulk requests and Pro+ ad control.` : `${COMPARE_QUOTA_PRO} comparaisons, demandes groupées et contrôle pub Pro+.`)}
                      </p>
                    </div>
                  </div>

                  <div className="guide-card mt-10">
                    <span className="eyebrow">{en ? 'Try a first search after signup (optional)' : 'Choisir une première recherche (optionnel)'}</span>
                    <div className="chips mt-6">
                      {FIRST_SEARCH_EXAMPLES.map((item) => {
                        const active = selectedSearch === item.query;
                        return (
                          <button
                            key={item.query}
                            type="button"
                            className={`chip${active ? ' active' : ''}`}
                            aria-pressed={active}
                            onClick={() => setSelectedSearch(active ? null : item.query)}
                          >
                            <span className="dot" />{en ? item.en : item.fr}
                          </button>
                        );
                      })}
                    </div>
                    <p className="tiny muted mt-4">
                      {selectedSearch
                        ? (en ? `We will launch "${selectedSearch}" right after your account opens.` : `La recherche « ${selectedSearch} » s’ouvrira juste après votre inscription.`)
                        : (en ? 'You can also skip and explore the map directly.' : 'Vous pourrez aussi explorer directement la carte.')}
                    </p>
                  </div>

                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => setStep(3)}>
                      <ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}
                    </button>
                    <button className="btn" type="button" onClick={() => setStep(5)}>
                      {en ? 'Create my access' : 'Finaliser mon accès'} <ArrowRight size={15} />
                    </button>
                  </div>
                </div>
              )}

              {step === 5 && (
                <div key="auth-step-5" className="cardbox auth-step-anim">
                  <div className="cardbox auth-summary-box mb-8">
                    <div className="kv"><span>{en ? 'First name' : 'Prénom'}</span><b>{firstName.trim()}</b></div>
                    <div className="kv"><span>{en ? 'Mode' : 'Parcours'}</span><b>{intent === 'seller' ? (en ? 'Seller' : 'Vendeur / offreur') : (en ? 'Buyer' : 'Acheteur')}</b></div>
                    {selectedSearch && (
                      <div className="kv"><span>{en ? 'First search' : 'Première recherche'}</span><b>{selectedSearch}</b></div>
                    )}
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-email">{en ? 'Email' : 'E-mail'}</label>
                    <input
                      id="v13-auth-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      className="field"
                      placeholder={en ? 'you@example.com' : 'vous@exemple.com'}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-password">{en ? 'Password' : 'Mot de passe'}</label>
                    <input
                      id="v13-auth-password"
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      required
                      className="field"
                      placeholder={en ? 'At least 6 characters' : '6 caractères minimum'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-phone">{en ? 'Phone (optional)' : 'Téléphone (optionnel)'}</label>
                    <input
                      id="v13-auth-phone"
                      name="phone"
                      inputMode="tel"
                      autoComplete="tel"
                      className="field"
                      placeholder="+228 90 12 34 56"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                    <p className="tiny muted mt-4">
                      {en ? `Helpful for local sellers. Status: ${phoneDeclarationLabel()}.` : `Pratique pour les vendeurs locaux. Statut : ${phoneDeclarationLabel()}.`}
                    </p>
                  </div>
                  <label className="auth-consent">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                    <span>
                      {en ? (
                        <>I accept the <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('conditions')}>terms of use</button> and consent to the data practices in the <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('confidentialite')}>privacy policy</button>.</>
                      ) : (
                        <>J’accepte les <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('conditions')}>conditions d’utilisation</button> et je consens au traitement de mes données décrit dans la <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('confidentialite')}>politique de confidentialité</button>.</>
                      )}
                    </span>
                  </label>
                  {error && <p className="form-alert" role="alert">{error}</p>}
                  {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => { setError(null); setStep(4); }}>
                      <ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}
                    </button>
                    <button className="btn" type="submit" disabled={!canSubmit}>
                      {busy ? (en ? 'One moment…' : 'Un instant…') : (en ? 'Create my account' : 'Créer mon compte')}
                    </button>
                  </div>
                </div>
              )}

              <button
                className="btn ghost sm mt-8"
                type="button"
                onClick={() => { setMode('signin'); setError(null); setNotice(null); }}
              >
                {en ? 'Already have an account? Sign in' : 'Déjà un compte ? Se connecter'}
              </button>
              <p className="auth-foot"><ShieldCheck size={13} /> {en ? 'No account is required just to explore the map.' : "Aucune inscription n'est demandée pour explorer la carte."}</p>
            </form>
          ) : (
            <form className="cardbox" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void submit(); }}>
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-email">{en ? 'Email' : 'E-mail'}</label>
                <input id="v13-auth-email" name="email" type="email" autoComplete="email" required className="field" placeholder={en ? 'you@example.com' : 'vous@exemple.com'} value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-password">{en ? 'Password' : 'Mot de passe'}</label>
                <input id="v13-auth-password" name="password" type="password" autoComplete="current-password" required className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <button className="btn mt-12" type="submit" disabled={!canSubmit}>
                {busy ? (en ? 'One moment…' : 'Un instant…') : (en ? 'Sign in' : 'Se connecter')}
              </button>
              {error && <p className="form-alert" role="alert">{error}</p>}
              {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
              <button className="btn ghost sm mt-8" type="button" onClick={() => { setMode('signup'); setStep(1); setError(null); setNotice(null); }}>
                {en ? 'No account yet? Start onboarding' : 'Pas encore de compte ? Créer un compte'}
              </button>
              <p className="auth-foot"><ShieldCheck size={13} /> {en ? 'No account is required just to explore the map.' : "Aucune inscription n'est demandée pour explorer la carte."}</p>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
