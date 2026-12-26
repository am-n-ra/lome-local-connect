// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(async () => ({})),
  signIn: vi.fn(async () => ({})),
  getSession: vi.fn(async (): Promise<{ data: { user: unknown } }> => ({ data: { user: { id: 'u1', email: 'ama@example.com', name: 'Ama' } } })),
  sendVerificationOtp: vi.fn(async () => ({})),
  verifyEmail: vi.fn(async (): Promise<Record<string, unknown>> => ({ data: { user: { id: 'u1', email: 'ama@example.com', name: 'Ama' } } })),
}));
vi.mock('../auth', () => ({
  authClient: {
    signUp: { email: mocks.signUp },
    signIn: { email: mocks.signIn },
    getSession: mocks.getSession,
    emailOtp: { sendVerificationOtp: mocks.sendVerificationOtp, verifyEmail: mocks.verifyEmail },
  },
  getAuthToken: vi.fn(async () => 'header.payload.signature'),
}));
vi.mock('./api', () => ({ setDeclaredPhone: vi.fn(async () => ({ ok: true })) }));

import { AuthSheetV13 } from './AuthSheetV13';

const { signUp, signIn, getSession, sendVerificationOtp, verifyEmail } = mocks;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  signUp.mockClear(); signIn.mockClear(); getSession.mockClear(); sendVerificationOtp.mockClear(); verifyEmail.mockClear();
  signUp.mockResolvedValue({});
  signIn.mockResolvedValue({});
  getSession.mockResolvedValue({ data: { user: { id: 'u1', email: 'ama@example.com', name: 'Ama' } } });
  sendVerificationOtp.mockResolvedValue({});
  verifyEmail.mockResolvedValue({ data: { user: { id: 'u1', email: 'ama@example.com', name: 'Ama' } } });
  window.localStorage.clear();
  window.localStorage.setItem('omni_locale_v1', 'fr');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderUi(mode: 'signin' | 'signup', onAuthenticated = vi.fn()) {
  act(() => {
    root.render(<AuthSheetV13 initialMode={mode} onAuthenticated={onAuthenticated} onClose={() => {}} onOpenLegal={() => {}} />);
  });
  return onAuthenticated;
}

function text() { return container.textContent ?? ''; }
function submitButton() {
  return container.querySelector<HTMLButtonElement>('button[type="submit"]');
}
function findButton(label: string) {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes(label)) ?? null;
}
function typeInto(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  act(() => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
}
function checkConsent() {
  const box = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (box && !box.checked) act(() => { box.click(); });
}
function fillSignup(name: string, email: string, password: string) {
  // Étape 1 : Prénom + intention
  typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, name);
  act(() => { findButton('Continuer')!.click(); });
  // Étape 2 : Personnalisation + aperçu interactif
  act(() => { findButton('Continuer')!.click(); });
  // Étape 3 : Mot de passe + Téléphone (optionnel)
  typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, password);
  act(() => { findButton('Continuer')!.click(); });
  // Étape 4 : E-mail + Consentement
  typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, email);
  checkConsent();
}

describe('AUTH-CREATE — parcours multi-étapes nom, choix, mot de passe, e-mail', () => {
  it('en mode signup, démarre sur Prénom + choix puis avance jusqu’à Mot de passe, Téléphone et E-mail', () => {
    renderUi('signup');
    expect(text()).toContain('Créez votre compte.');
    expect(text()).toContain('Prénom');
    expect(text()).not.toMatch(/code à 4 chiffres/i);
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, 'Ama');
    act(() => { findButton('Continuer')!.click(); });
    expect(text()).toContain('Personnaliser votre expérience');
    act(() => { findButton('Continuer')!.click(); });
    expect(text()).toContain('Mot de passe');
    expect(text()).toContain('Téléphone (optionnel)');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    act(() => { findButton('Continuer')!.click(); });
    expect(text()).toContain('E-mail');
    expect(text()).toContain('Créer mon compte');
  });

  it('le Prénom est REQUIS à l’étape 1 avant de continuer', () => {
    renderUi('signup');
    expect(text()).not.toContain('Prénom (optionnel)');
    expect(findButton('Continuer')!.disabled).toBe(true);
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, 'Ama');
    expect(findButton('Continuer')!.disabled).toBe(false);
  });

  it('en mode signin, reste sur 1 seul écran sans prénom ni téléphone', () => {
    renderUi('signin');
    expect(text()).toContain('Connectez-vous pour continuer.');
    expect(text()).toContain('Se connecter');
    expect(container.querySelector('#v13-auth-firstname')).toBeNull();
    expect(container.querySelector('#v13-auth-phone')).toBeNull();
  });

  it('bascule création ↔ connexion sur la même surface', () => {
    renderUi('signin');
    const toggle = findButton('Créer un compte')!;
    expect(toggle.textContent).toContain('Créer un compte');
    act(() => toggle.click());
    expect(text()).toContain('Créez votre compte.');
    expect(findButton('Se connecter')?.textContent).toContain('Se connecter');
  });

  it('le bouton Créer mon compte reste désactivé tant que e-mail + consentement ne sont pas valides à l’étape 4', () => {
    renderUi('signup');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, 'Ama');
    act(() => { findButton('Continuer')!.click(); });
    act(() => { findButton('Continuer')!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    act(() => { findButton('Continuer')!.click(); });
    expect(submitButton()!.disabled).toBe(true);
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, 'ama@example.com');
    expect(submitButton()!.disabled).toBe(true); // consentement requis
    checkConsent();
    expect(submitButton()!.disabled).toBe(false);
  });

  it('soumettre en mode création appelle la VRAIE création de compte puis onAuthenticated', async () => {
    signUp.mockResolvedValue({ data: { token: 'opaque-session-token', user: { id: 'u1', email: 'ama@example.com', name: 'Ama' } } });
    const onAuth = renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(signUp).toHaveBeenCalledWith({ email: 'ama@example.com', password: 'secret6', name: 'Ama' });
    expect(signIn).not.toHaveBeenCalled();
    expect(onAuth).toHaveBeenCalledWith({ id: 'u1', email: 'ama@example.com', name: 'Ama' }, true);
    expect(window.localStorage.getItem('omni-signup-intent')).toBe('buyer');
  });
});

describe('BRANCH-2 — confirmation e-mail par CODE (OTP), envoi automatique, renvoi différé', () => {
  it('quand la création n\'ouvre pas de session, l\'état de confirmation demande le CODE reçu', async () => {
    getSession.mockResolvedValue({ data: { user: null } });
    renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(text()).toContain('Confirmez votre e-mail.');
    expect(text()).toContain('ama@example.com');
    expect(text()).not.toContain('Si une confirmation par email est demandée');
    expect(sendVerificationOtp).toHaveBeenCalledWith({ email: 'ama@example.com', type: 'email-verification' });
    expect(container.querySelector('#v13-auth-code')).toBeTruthy();
    expect(text()).toContain('Confirmer mon adresse');
  });

  it('saisir le code reçu confirme l\'adresse et ouvre la session (verifyEmail appelé)', async () => {
    getSession.mockResolvedValueOnce({ data: { user: null } });
    const onAuth = renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-code')!, '123456');
    await act(async () => { findButton('Confirmer mon adresse')!.click(); });
    expect(verifyEmail).toHaveBeenCalledWith({ email: 'ama@example.com', otp: '123456' });
    expect(onAuth).toHaveBeenCalledWith({ id: 'u1', email: 'ama@example.com', name: 'Ama' }, true);
  });

  it('un code invalide est dit comme tel, et laisse l\'utilisateur réessayer', async () => {
    getSession.mockResolvedValue({ data: { user: null } });
    verifyEmail.mockResolvedValue({ error: { message: 'Invalid OTP', code: 'INVALID_OTP' } });
    renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-code')!, '000000');
    await act(async () => { findButton('Confirmer mon adresse')!.click(); });
    expect(text()).toContain('Code incorrect ou expiré');
    expect(container.querySelector('#v13-auth-code')).toBeTruthy();
  });

  it('le renvoi n\'apparaît qu\'APRÈS un délai', async () => {
    vi.useFakeTimers();
    try {
      getSession.mockResolvedValue({ data: { user: null } });
      renderUi('signup');
      fillSignup('Ama', 'ama@example.com', 'secret6');
      await act(async () => { submitButton()!.click(); });
      expect(text()).toContain('Renvoyer le code dans');
      await act(async () => { vi.advanceTimersByTime(31000); });
      expect(findButton('Renvoyer le code')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('une connexion refusée pour e-mail non confirmé dit la VÉRITÉ et envoie un code', async () => {
    signIn.mockResolvedValue({ error: { message: 'Email not verified', code: 'EMAIL_NOT_VERIFIED' } });
    renderUi('signin');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, 'ama@example.com');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(text()).toContain('Confirmez votre e-mail.');
    expect(text()).not.toContain('Vérifiez vos identifiants');
    expect(sendVerificationOtp).toHaveBeenCalled();
  });

  it('un vrai mauvais mot de passe reste dit comme tel', async () => {
    signIn.mockResolvedValue({ error: { message: 'Invalid credentials', code: 'INVALID_EMAIL_OR_PASSWORD' } });
    renderUi('signin');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, 'ama@example.com');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(text()).toContain('Vérifiez vos identifiants');
    expect(sendVerificationOtp).not.toHaveBeenCalled();
  });
});

describe('AUTH-LOOP — un succès qui porte l\'utilisateur n\'est JAMAIS transformé en boucle OTP', () => {
  const directUser = { id: 'u1', email: 'ama@example.com', name: 'Ama' };

  it('la création réussie adopte l\'utilisateur SANS dépendre de get-session', async () => {
    signUp.mockResolvedValue({ data: { token: 'opaque-session-token', user: directUser } });
    getSession.mockResolvedValue({ data: { user: null } });
    const onAuth = renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(onAuth).toHaveBeenCalledWith(directUser, true);
    expect(text()).not.toContain('Confirmez votre e-mail.');
    expect(getSession).not.toHaveBeenCalled();
  });

  it('AUTH-VERIFY — une création SANS session (vérification requise) exige le CODE, jamais un accès direct', async () => {
    signUp.mockResolvedValue({ data: { user: directUser } });
    getSession.mockResolvedValue({ data: { user: null } });
    const onAuth = renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(onAuth).not.toHaveBeenCalled();
    expect(text()).toContain('Confirmez votre e-mail.');
    expect(sendVerificationOtp).toHaveBeenCalledWith({ email: 'ama@example.com', type: 'email-verification' });
  });

  it('la connexion réussie adopte l\'utilisateur au lieu de reboucler vers la confirmation', async () => {
    signIn.mockResolvedValue({ data: { user: directUser } });
    getSession.mockResolvedValue({ data: { user: null } });
    const onAuth = renderUi('signin');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, 'ama@example.com');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(onAuth).toHaveBeenCalledWith(directUser, false);
    expect(text()).not.toContain('Confirmez votre e-mail.');
    expect(getSession).not.toHaveBeenCalled();
  });

  it('un code juste ouvre la session même si get-session ne la confirme pas', async () => {
    getSession.mockResolvedValue({ data: { user: null } });
    verifyEmail.mockResolvedValue({ data: { user: directUser } });
    const onAuth = renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(container.querySelector('#v13-auth-code')).toBeTruthy();
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-code')!, '123456');
    await act(async () => { findButton('Confirmer mon adresse')!.click(); });
    expect(onAuth).toHaveBeenCalledWith(directUser, true);
  });

  it('un e-mail déjà pris bascule vers la connexion et le DIT', async () => {
    signUp.mockResolvedValue({ error: { message: 'User already exists', code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' } });
    renderUi('signup');
    fillSignup('Ama', 'ama@example.com', 'secret6');
    await act(async () => { submitButton()!.click(); });
    expect(text()).toContain('déjà un compte');
    expect(text()).toContain('Connectez-vous pour continuer.');
  });
});

describe('LEGAL — consentement au traitement et accès aux informations légales', () => {
  it('la création exige le consentement explicite (loi togolaise 2019-014)', () => {
    renderUi('signup');
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, 'Ama');
    act(() => { findButton('Continuer')!.click(); });
    act(() => { findButton('Continuer')!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    act(() => { findButton('Continuer')!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-email')!, 'ama@example.com');
    expect(submitButton()!.disabled).toBe(true);
    const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(checkbox).toBeTruthy();
    act(() => { checkbox.click(); });
    expect(submitButton()!.disabled).toBe(false);
  });

  it('les liens Confidentialité / Conditions ouvrent la feuille légale', () => {
    const onOpenLegal = vi.fn();
    act(() => {
      root.render(<AuthSheetV13 initialMode="signup" onAuthenticated={vi.fn()} onClose={() => {}} onOpenLegal={onOpenLegal} />);
    });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-firstname')!, 'Ama');
    act(() => { findButton('Continuer')!.click(); });
    act(() => { findButton('Continuer')!.click(); });
    typeInto(container.querySelector<HTMLInputElement>('#v13-auth-password')!, 'secret6');
    act(() => { findButton('Continuer')!.click(); });
    const links = [...container.querySelectorAll<HTMLButtonElement>('button.linkbtn')];
    const labels = links.map((l) => l.textContent);
    expect(labels.some((l) => /conditions/i.test(l ?? ''))).toBe(true);
    expect(labels.some((l) => /confidentialit/i.test(l ?? ''))).toBe(true);
    act(() => links.find((l) => /confidentialit/i.test(l.textContent ?? ''))!.click());
    expect(onOpenLegal).toHaveBeenCalledWith('confidentialite');
  });
});
