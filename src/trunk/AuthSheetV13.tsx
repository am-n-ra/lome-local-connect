import { FormEvent, useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, ShieldCheck, Store, Search, X } from 'lucide-react';
import { authClient, getAuthToken } from '../auth';
import { normalizeTogoPhone, phoneDeclarationLabel } from '../domain/phone';
import { AVAILABILITY_SILENCE_WARNING_MIN } from '../domain/omni-core-rules';
import { setDeclaredPhone } from './api';
import { authErrorOf, sessionUserFromAuthResult, authResultHasSession, type SessionUser } from './auth-session';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import { trapDrawerFocus } from './ui-helpers';
import { OmniLogo } from './OmniLogo';

const RESEND_DELAY_SECONDS = 30;
const SIGNUP_INTENT_KEY = 'omni-signup-intent';
const SIGNUP_PREFS_KEY = 'omni-signup-prefs';

export type AuthMode = 'signin' | 'signup';
type SignupStep = 1 | 2 | 3 | 4;

const INTEREST_OPTIONS = [
  { id: 'local', fr: 'Produits locaux', en: 'Local goods' },
  { id: 'services', fr: 'Services', en: 'Services' },
  { id: 'online', fr: 'Offres & sites en ligne', en: 'Online offers' },
  { id: 'deals', fr: 'Remises immédiates', en: 'Instant discounts' },
  { id: 'free', fr: 'Dons gratuits (100 %)', en: 'Zero-cost gifts (100%)' },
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
      persistLocale(locale);
    } catch {
      /* non-fatal */
    }
  }, [intent, prefs, locale]);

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

  const goStep3Next = () => {
    setError(null);
    if (!passwordOk) {
      setError('Mot de passe requis : 6 caractères minimum.');
      return;
    }
    const phoneTrimmed = phone.trim();
    if (phoneTrimmed !== '' && normalizeTogoPhone(phoneTrimmed) === null) {
      setError('Numéro invalide : attendu +228 puis 8 chiffres (ou laissez vide).');
      return;
    }
    setStep(4);
  };

  const submit = useCallback(async () => {
    if (busy || !email.trim() || password.length < 6) return;
    if (mode === 'signup' && (!nameOk || !consent)) return;
    const phoneTrimmed = phone.trim();
    if (mode === 'signup' && phoneTrimmed !== '' && normalizeTogoPhone(phoneTrimmed) === null) {
      setError('Numéro invalide : attendu +228 puis 8 chiffres (ou laissez vide).');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!authClient) {
        setError("L'authentification n'est pas configurée dans cet environnement.");
        return;
      }
      if (mode === 'signup') {
        persistSignupMeta();
        const result = await authClient.signUp.email({ email: email.trim(), password, name: firstName.trim() });
        const failure = authErrorOf(result);
        if (failure) {
          if (isExistingAccount(failure)) {
            setMode('signin');
            setError('Cet e-mail a déjà un compte. Saisissez votre mot de passe pour vous connecter.');
          } else {
            setError('Création impossible. Vérifiez vos informations et réessayez.');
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
            setError('Connexion impossible. Vérifiez vos identifiants.');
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
      setError('Connexion impossible pour le moment. Vérifiez votre connexion, puis réessayez.');
    } catch (caught) {
      const failure = authErrorOf(caught);
      if (mode === 'signup' && failure && isExistingAccount(failure)) {
        setMode('signin');
        setError('Cet e-mail a déjà un compte. Saisissez votre mot de passe pour vous connecter.');
      } else if (mode === 'signin' && failure && isUnverifiedEmail(failure)) {
        setAwaitingConfirm(email.trim());
        await sendConfirmation(email.trim());
      } else {
        setError('Connexion impossible pour le moment. Vérifiez votre connexion, puis réessayez.');
      }
    } finally {
      setBusy(false);
    }
  }, [busy, nameOk, consent, email, password, phone, firstName, mode, persistSignupMeta, sendConfirmation, finishAuthenticated]);

  const resend = useCallback(async () => {
    if (!awaitingConfirm || resending || resendIn > 0) return;
    setResending(true);
    setNotice(null);
    await sendConfirmation(awaitingConfirm);
    setResending(false);
    setNotice(`Nouveau code envoyé à ${awaitingConfirm}. Vérifiez aussi vos indésirables.`);
  }, [awaitingConfirm, resending, resendIn, sendConfirmation]);

  const verifyCode = useCallback(async () => {
    const trimmed = code.trim();
    if (!awaitingConfirm || verifying || trimmed.length === 0) return;
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      if (!authClient) { setError("L'authentification n'est pas configurée dans cet environnement."); return; }
      const result = await authClient.emailOtp.verifyEmail({ email: awaitingConfirm, otp: trimmed });
      const failure = authErrorOf(result);
      if (failure) {
        setError(isBadCode(failure) ? 'Code incorrect ou expiré. Vérifiez le code reçu, ou demandez-en un nouveau.' : 'La vérification a échoué. Réessayez.');
        return;
      }
      const verifiedUser = sessionUserFromAuthResult(result);
      if (verifiedUser) { await finishAuthenticated(verifiedUser, phone.trim(), true); return; }
      const session = await authClient.getSession();
      const user = sessionUserFromAuthResult(session);
      if (user) { await finishAuthenticated(user, phone.trim(), true); return; }
      const passwordNow = password;
      if (passwordNow.length >= 6) {
        try {
          const signedIn = await authClient.signIn.email({ email: awaitingConfirm, password: passwordNow });
          const signedInUser = sessionUserFromAuthResult(signedIn);
          if (signedInUser) { await finishAuthenticated(signedInUser, phone.trim(), true); return; }
        } catch {
          /* retombe sur la connexion manuelle */
        }
      }
      setNotice('Adresse confirmée. Saisissez votre mot de passe pour vous connecter.');
      setAwaitingConfirm(null);
      setMode('signin');
    } catch (caught) {
      const failure = authErrorOf(caught);
      setError(failure && isBadCode(failure) ? 'Code incorrect ou expiré. Vérifiez le code reçu, ou demandez-en un nouveau.' : 'La vérification a échoué. Réessayez.');
    } finally {
      setVerifying(false);
    }
  }, [awaitingConfirm, verifying, code, finishAuthenticated, password, phone]);

  return (
    <section
      className="sheet h-mid auth-sheet"
      data-sheet="auth"
      role="dialog"
      aria-modal="true"
      aria-label={awaitingConfirm ? 'Confirmez votre e-mail' : isSignup ? 'Création de compte' : 'Connexion'}
      onKeyDown={trapDrawerFocus}
    >
      <div className="handle" />
      <div className="sheet-head">
        <div className="auth-head-brand">
          <OmniLogo size={32} />
          <div>
            <div className="eyebrow">
              {awaitingConfirm
                ? 'Dernière étape'
                : isSignup
                  ? (en ? `Step ${step} of 4 · Guided setup` : `Étape ${step} sur 4 · Accueil personnalisé`)
                  : 'Accès à votre espace'}
            </div>
            <h1>{awaitingConfirm ? 'Confirmez votre e-mail.' : isSignup ? 'Créez votre compte.' : 'Connectez-vous pour continuer.'}</h1>
          </div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>

      {awaitingConfirm ? (
        <div className="sheet-stack">
          <p className="sub">Nous avons envoyé un <b>code</b> de confirmation à <b>{awaitingConfirm}</b>. Saisissez-le pour ouvrir votre accès immédiat.</p>
          <div className="auth-steps">
            <div className="auth-step-row"><span className="guide-num">1</span><span>Ouvrez l'e-mail envoyé par Omni</span></div>
            <div className="auth-step-row"><span className="guide-num">2</span><span>Saisissez le code ci-dessous</span></div>
          </div>
          <div className="cardbox">
            <label className="label mt-0" htmlFor="v13-auth-code">Code de confirmation</label>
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
              {verifying ? 'Vérification…' : 'Confirmer mon adresse'}
            </button>
            {error && <p className="form-alert" role="alert">{error}</p>}
            {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
          </div>
          <div className="auth-secondary-actions">
            <p className="tiny muted">Rien reçu ? Vérifiez vos courriers indésirables.</p>
            {resendIn > 0 ? (
              <button className="btn ghost sm" type="button" disabled>
                Renvoyer le code dans {resendIn} s
              </button>
            ) : (
              <button className="btn ghost sm" type="button" onClick={() => void resend()} disabled={resending}>
                {resending ? 'Envoi…' : 'Renvoyer le code'}
              </button>
            )}
            <button className="btn ghost sm" type="button" onClick={() => { setAwaitingConfirm(null); setCode(''); setMode('signin'); setError(null); setNotice(null); }}>
              Déjà confirmé : me connecter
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
            <div className="auth-step-progress" aria-label={`Progression : étape ${step} sur 4`}>
              {([1, 2, 3, 4] as const).map((s) => (
                <span key={s} className={`auth-step-bar${s === step ? ' active' : s < step ? ' done' : ''}`} />
              ))}
            </div>
          )}

          {!authClient && (
            <p className="form-alert" role="status">L’ouverture de compte est momentanément indisponible. Réessayez plus tard.</p>
          )}

          {isSignup ? (
            <form className="cardbox" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (step === 4) void submit(); }}>
              {step === 1 && (
                <>
                  <div className="inline-row-between mb-6">
                    <span className="eyebrow">{en ? 'Who are you?' : 'Faisons connaissance'}</span>
                    <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
                      <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
                      <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
                    </div>
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-firstname">Prénom</label>
                    <input id="v13-auth-firstname" name="firstName" className="field" placeholder="Ama" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                  </div>
                  <div className="field-group mt-8">
                    <span className="label">{en ? 'How do you plan to start?' : 'Comment souhaitez-vous démarrer ?'}</span>
                    <div className="welcome-role-grid mt-4">
                      <button
                        type="button"
                        className={`welcome-role-card${intent === 'buyer' ? ' active' : ''}`}
                        aria-pressed={intent === 'buyer'}
                        onClick={() => setIntent('buyer')}
                      >
                        <span className="welcome-role-icon" aria-hidden="true"><Search size={16} /></span>
                        <span className="welcome-role-copy">
                          <strong>{en ? 'Find & compare offers' : 'Chercher & comparer'}</strong>
                          <small>{en ? 'Places, services, online shops' : 'Lieux, services et sites web'}</small>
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
                  </div>
                  <button
                    className="btn mt-12"
                    type="button"
                    disabled={!nameOk}
                    onClick={() => { setError(null); setStep(2); }}
                  >
                    {en ? 'Continue' : 'Continuer'} <ArrowRight size={15} />
                  </button>
                </>
              )}

              {step === 2 && (
                <>
                  <div className="eyebrow">{en ? 'Personalize Omni' : 'Personnaliser votre expérience'}</div>
                  <p className="tiny muted mt-4">
                    {en
                      ? `Hi ${firstName.trim()}, choose what matters most to you:`
                      : `Enchanté ${firstName.trim()}, choisissez ce qui vous intéresse en priorité :`}
                  </p>
                  <div className="chips mt-8">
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
                      <span className="tiny"><Clock3 size={13} /> {en ? `${AVAILABILITY_SILENCE_WARNING_MIN}-min rule` : `Règle des ${AVAILABILITY_SILENCE_WARNING_MIN} min`}</span>
                      <button
                        type="button"
                        className={`chip${previewSilent ? ' active' : ''}`}
                        aria-pressed={previewSilent}
                        onClick={() => setPreviewSilent((s) => !s)}
                      >
                        <span className="dot" />{previewSilent ? (en ? 'Silent 6 min' : 'Silence 6 min') : (en ? 'Merchant active' : 'Vendeur actif')}
                      </button>
                    </div>
                    <p className="tiny muted mt-4">
                      {previewSilent
                        ? 'Sans réponse après 5 min, Omni vous prévient avant tout déplacement.'
                        : 'Confirmé en direct, avec code QR de remise de 1 % à 100 %.'}
                    </p>
                  </div>
                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => setStep(1)}><ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}</button>
                    <button className="btn" type="button" onClick={() => { setError(null); setStep(3); }}>{en ? 'Continue' : 'Continuer'} <ArrowRight size={15} /></button>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div className="eyebrow">{en ? 'Security & phone' : 'Sécurité & contact'}</div>
                  <div className="field-group mt-6">
                    <label className="label" htmlFor="v13-auth-password">Mot de passe</label>
                    <input
                      id="v13-auth-password"
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      required
                      className="field"
                      placeholder="6 caractères minimum"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-phone">Téléphone (optionnel)</label>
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
                    <p className="tiny muted mt-4">Pratique pour les vendeurs locaux. Statut : {phoneDeclarationLabel()}.</p>
                  </div>
                  {error && <p className="form-alert" role="alert">{error}</p>}
                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => { setError(null); setStep(2); }}><ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}</button>
                    <button className="btn" type="button" disabled={!passwordOk} onClick={goStep3Next}>{en ? 'Continue' : 'Continuer'} <ArrowRight size={15} /></button>
                  </div>
                </>
              )}

              {step === 4 && (
                <>
                  <div className="cardbox mb-8">
                    <div className="kv"><span>Prénom</span><b>{firstName.trim()}</b></div>
                    <div className="kv"><span>Parcours</span><b>{intent === 'seller' ? 'Vendeur / offreur' : 'Acheteur'}</b></div>
                  </div>
                  <div className="field-group">
                    <label className="label" htmlFor="v13-auth-email">E-mail</label>
                    <input
                      id="v13-auth-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      className="field"
                      placeholder="vous@exemple.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  <label className="auth-consent">
                    <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                    <span>
                      J’accepte les <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('conditions')}>conditions d’utilisation</button> et je consens au traitement de mes données décrit dans la <button type="button" className="linkbtn btn-inline-link" onClick={() => onOpenLegal('confidentialite')}>politique de confidentialité</button>.
                    </span>
                  </label>
                  {error && <p className="form-alert" role="alert">{error}</p>}
                  {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
                  <div className="btnrow mt-12">
                    <button className="btn ghost sm" type="button" onClick={() => { setError(null); setStep(3); }}><ArrowLeft size={14} /> {en ? 'Back' : 'Retour'}</button>
                    <button className="btn" type="submit" disabled={!canSubmit}>
                      {busy ? 'Un instant…' : 'Créer mon compte'}
                    </button>
                  </div>
                </>
              )}

              <button
                className="btn ghost sm mt-8"
                type="button"
                onClick={() => { setMode('signin'); setError(null); setNotice(null); }}
              >
                Déjà un compte ? Se connecter
              </button>
              <p className="auth-foot"><ShieldCheck size={13} /> Aucune inscription n'est demandée pour explorer la carte.</p>
            </form>
          ) : (
            <form className="cardbox" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void submit(); }}>
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-email">E-mail</label>
                <input id="v13-auth-email" name="email" type="email" autoComplete="email" required className="field" placeholder="vous@exemple.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-password">Mot de passe</label>
                <input id="v13-auth-password" name="password" type="password" autoComplete="current-password" required className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <button className="btn mt-12" type="submit" disabled={!canSubmit}>
                {busy ? 'Un instant…' : 'Se connecter'}
              </button>
              {error && <p className="form-alert" role="alert">{error}</p>}
              {notice && <p className="tiny muted mt-8" role="status">{notice}</p>}
              <button className="btn ghost sm mt-8" type="button" onClick={() => { setMode('signup'); setStep(1); setError(null); setNotice(null); }}>
                Pas encore de compte ? Créer un compte
              </button>
              <p className="auth-foot"><ShieldCheck size={13} /> Aucune inscription n'est demandée pour explorer la carte.</p>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
