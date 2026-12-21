import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Check, MapPin, MessageSquare, QrCode, ShieldCheck, X } from 'lucide-react';
import { authClient, getAuthToken } from '../auth';
import { normalizeTogoPhone, phoneDeclarationLabel } from '../domain/phone';
import { setDeclaredPhone } from './api';
import { authErrorOf, sessionUserFromAuthResult, authResultHasSession, type SessionUser } from './auth-session';
import { trapDrawerFocus } from './ui-helpers';
import { OmniLogo } from './OmniLogo';

/** BRANCH-2 : délai (s) avant que « Renvoyer » ne redevienne disponible. */
const RESEND_DELAY_SECONDS = 30;

export type AuthMode = 'signin' | 'signup';

type AuthSheetV13Props = {
  /** Which tab the screen opens on. The menu promises « Créer un compte » -> `signup` ;
   *  a gated action needs an existing account -> `signin`. */
  initialMode: AuthMode;
  /** Optional contextual message explaining what stays saved across sign-in/up (e.g. search query). */
  contextHint?: string | null;
  /** Called with the REAL session once the account is created / signed in. */
  onAuthenticated: (user: SessionUser, created: boolean) => Promise<void> | void;
  /** S-16 / S3-a : close without authenticating. */
  onClose: () => void;
  /** BRANCHES : open the legal sheet (confidentialité / conditions / mentions). */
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
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [awaitingConfirm, setAwaitingConfirm] = useState<string | null>(null);
  const [resending, setResending] = useState(false);
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [consent, setConsent] = useState(false);

  const isSignup = mode === 'signup';
  const nameOk = firstName.trim().length > 0;
  const canSubmit = !busy && (!isSignup || (nameOk && consent)) && email.trim().length > 0 && password.length >= 6;

  const sendConfirmation = useCallback(async (address: string) => {
    if (!authClient) return;
    setResendIn(RESEND_DELAY_SECONDS);
    try {
      await authClient.emailOtp.sendVerificationOtp({ email: address, type: 'email-verification' });
    } catch {
      /* best-effort : l'écran propose de renvoyer */
    }
  }, []);

  useEffect(() => {
    if (!awaitingConfirm || resendIn <= 0) return;
    const id = window.setInterval(() => setResendIn((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => window.clearInterval(id);
  }, [awaitingConfirm, resendIn]);

  const finishAuthenticated = useCallback(async (user: SessionUser, declaredPhone: string, created = false) => {
    if (declaredPhone !== '') {
      try {
        const token = await getAuthToken();
        if (token) await setDeclaredPhone({ token, phone: declaredPhone });
      } catch {
        /* best-effort : le numéro reste déclarable depuis le Compte */
      }
    }
    await onAuthenticated(user, created);
  }, [onAuthenticated]);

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
  }, [busy, nameOk, consent, email, password, phone, firstName, mode, sendConfirmation, finishAuthenticated]);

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
      if (verifiedUser) { await finishAuthenticated(verifiedUser, '', true); return; }
      const session = await authClient.getSession();
      const user = sessionUserFromAuthResult(session);
      if (user) { await finishAuthenticated(user, '', true); return; }
      const passwordNow = password;
      if (passwordNow.length >= 6) {
        try {
          const signedIn = await authClient.signIn.email({ email: awaitingConfirm, password: passwordNow });
          const signedInUser = sessionUserFromAuthResult(signedIn);
          if (signedInUser) { await finishAuthenticated(signedInUser, '', true); return; }
        } catch {
          /* retombe sur la connexion manuelle ci-dessous */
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
  }, [awaitingConfirm, verifying, code, finishAuthenticated, password]);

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
            <div className="eyebrow">{awaitingConfirm ? 'Dernière étape' : isSignup ? 'Gratuit · 15 secondes' : 'Accès à votre espace'}</div>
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
            <label className="label" htmlFor="v13-auth-code" style={{ marginTop: 0 }}>Code de confirmation</label>
            <input
              id="v13-auth-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              className="field auth-code-input"
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button className="btn" style={{ marginTop: 12 }} type="button" onClick={() => void verifyCode()} disabled={verifying || code.trim().length === 0}>
              {verifying ? 'Vérification…' : 'Confirmer mon adresse'}
            </button>
            {error && <p className="form-alert" role="alert">{error}</p>}
            {notice && <p className="tiny muted" style={{ marginTop: 8 }} role="status">{notice}</p>}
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
            <div className="auth-value-card">
              <div className="auth-value-row">
                <MapPin size={15} />
                <span><b>Stock vérifié</b> et itinéraire exact avant de sortir.</span>
              </div>
              <div className="auth-value-row">
                <MessageSquare size={15} />
                <span><b>Suivi &amp; chat</b> avec prix figé au même endroit.</span>
              </div>
              <div className="auth-value-row">
                <QrCode size={15} />
                <span><b>Code &amp; QR Omni :</b> remise immédiate incluse.</span>
              </div>
            </div>
          )}

          {!authClient && (
            <p className="form-alert" role="status">L’ouverture de compte est momentanément indisponible. Réessayez plus tard.</p>
          )}

          <form className="cardbox" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void submit(); }}>
            {isSignup && (
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-firstname">Prénom</label>
                <input id="v13-auth-firstname" name="firstName" className="field" placeholder="Ama" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
              </div>
            )}
            <div className="field-group">
              <label className="label" htmlFor="v13-auth-email">E-mail</label>
              <input id="v13-auth-email" name="email" type="email" autoComplete="email" required className="field" placeholder="vous@exemple.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="field-group">
              <label className="label" htmlFor="v13-auth-password">Mot de passe</label>
              <input id="v13-auth-password" name="password" type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} required className="field" placeholder={isSignup ? '6 caractères minimum' : undefined} value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {isSignup && (
              <div className="field-group">
                <label className="label" htmlFor="v13-auth-phone">Téléphone (optionnel)</label>
                <input id="v13-auth-phone" name="phone" inputMode="tel" autoComplete="tel" className="field" placeholder="+228 90 12 34 56" value={phone} onChange={(e) => setPhone(e.target.value)} />
                <p className="tiny muted" style={{ marginTop: 4 }}>Pratique pour les vendeurs locaux. Statut : {phoneDeclarationLabel()}.</p>
              </div>
            )}
            {isSignup && (
              <label className="auth-consent">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required />
                <span>
                  J’accepte les <button type="button" className="linkbtn" style={{ display: 'inline', minHeight: 0, padding: 0, textDecoration: 'underline' }} onClick={() => onOpenLegal('conditions')}>conditions d’utilisation</button> et je consens au traitement de mes données décrit dans la <button type="button" className="linkbtn" style={{ display: 'inline', minHeight: 0, padding: 0, textDecoration: 'underline' }} onClick={() => onOpenLegal('confidentialite')}>politique de confidentialité</button>.
                </span>
              </label>
            )}
            <button className="btn" type="submit" style={{ marginTop: 12 }} disabled={!canSubmit}>
              {busy ? 'Un instant…' : isSignup ? 'Créer mon compte' : 'Se connecter'}
            </button>
            {error && <p className="form-alert" role="alert">{error}</p>}
            {notice && <p className="tiny muted" style={{ marginTop: 8 }} role="status">{notice}</p>}
            <button className="btn ghost sm" style={{ marginTop: 8 }} type="button" onClick={() => { setMode(isSignup ? 'signin' : 'signup'); setError(null); setNotice(null); }}>
              {isSignup ? 'Déjà un compte ? Se connecter' : 'Pas encore de compte ? Créer un compte'}
            </button>
            <p className="auth-foot"><ShieldCheck size={13} /> Aucune inscription n'est demandée pour explorer la carte.</p>
          </form>
        </div>
      )}
    </section>
  );
}
