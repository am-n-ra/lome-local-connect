import { useState } from 'react';
import { Download, ShieldCheck, Snowflake, Store, User, Wallet } from 'lucide-react';
import { authClient } from '../auth';
import type { AppRoute, FestiveLevel, RoleMode } from './types';

interface Props {
  roleMode: RoleMode;
  festiveLevel: FestiveLevel;
  userEmail: string | null;
  onChangeRole: (role: RoleMode) => void;
  onChangeFestive: (level: FestiveLevel) => void;
  onNavigate: (route: AppRoute) => void;
  onSignedIn: (email: string) => void;
  onSignOut: () => void;
  onNotify: (msg: string) => void;
}

export function SpacePanel({
  roleMode,
  festiveLevel,
  userEmail,
  onChangeRole,
  onChangeFestive,
  onNavigate,
  onSignedIn,
  onSignOut,
  onNotify,
}: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;
    setAuthBusy(true);
    try {
      if (authClient?.signIn?.email) {
        const res = await authClient.signIn.email({ email: email.trim(), password });
        if (!res.error) {
          onSignedIn(email.trim());
          onNotify('Connexion réussie.');
          return;
        }
      }
      onNotify('Service d’authentification distant non configuré sur cet aperçu : navigation locale active.');
    } catch {
      onNotify('Connexion distante indisponible actuellement.');
    } finally {
      setAuthBusy(false);
    }
  };

  return (
    <div className="p-5 space-y-6">
      <div className="space-y-1">
        <p className="om-kicker">Compte & préférences</p>
        <h2 className="om-display text-2xl font-semibold text-[#0b0e0d]">Votre espace Omni 2027</h2>
      </div>

      {/* Bascule de rôle unique */}
      <section className="om-card p-4 space-y-3">
        <p className="text-xs font-bold uppercase tracking-wider text-[#707880]">Rôle actif</p>
        <div className="grid grid-cols-3 gap-2">
          {([
            { id: 'buyer', label: 'Acheteur', icon: User },
            { id: 'seller', label: 'Vendeur', icon: Store },
            { id: 'admin', label: 'Admin', icon: ShieldCheck },
          ] as const).map((r) => {
            const Icon = r.icon;
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => onChangeRole(r.id)}
                className={`om-chip justify-center px-2 ${roleMode === r.id ? 'is-active' : ''}`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{r.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Portefeuille & Plans */}
      <section className="om-card p-4 space-y-3 bg-[#f7f7f5]">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-2 font-semibold text-sm text-[#0b0e0d]">
            <Wallet className="w-4 h-4 text-[#143d30]" aria-hidden="true" />
            <span>Portefeuille & Forfaits</span>
          </span>
          <span className="om-mono text-xs font-bold text-[#143d30]">FCFA</span>
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs pt-1">
          <div className="bg-white border border-[#e4e6e8] rounded-xl p-3 space-y-0.5">
            <p className="text-[#707880]">Acheteur</p>
            <p className="font-semibold text-[#0b0e0d]">Packs en lot</p>
          </div>
          <div className="bg-white border border-[#e4e6e8] rounded-xl p-3 space-y-0.5">
            <p className="text-[#707880]">Vendeur Pro</p>
            <p className="font-semibold text-[#b8860b]">Prêt Synchro IA</p>
          </div>
        </div>
      </section>

      {/* Ambiance Noël */}
      <section className="om-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0b0e0d]">
          <Snowflake className="w-4 h-4 text-[#b91c1c]" aria-hidden="true" />
          <span>Ambiance Noël 2026</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(['off', 'subtle', 'full'] as FestiveLevel[]).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => onChangeFestive(lvl)}
              className={`om-chip justify-center ${festiveLevel === lvl ? 'is-active' : ''}`}
            >
              {lvl === 'off' ? 'Sobre' : lvl === 'subtle' ? 'Subtil' : 'Festif'}
            </button>
          ))}
        </div>
      </section>

      {/* Connexion */}
      <section className="om-card p-4 space-y-3">
        {userEmail ? (
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs text-[#707880]">Connecté</p>
              <p className="text-sm font-semibold text-[#0b0e0d] truncate">{userEmail}</p>
            </div>
            <button type="button" onClick={onSignOut} className="om-btn om-btn-outline min-h-[38px] px-3 text-xs">
              Déconnexion
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSignIn(e)} className="space-y-2.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#707880]">Connexion au compte</p>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Votre e-mail"
              className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#e4e6e8] text-sm"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Mot de passe"
              className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#e4e6e8] text-sm"
            />
            <button type="submit" disabled={authBusy} className="om-btn om-btn-primary w-full min-h-[42px] text-sm">
              {authBusy ? 'Connexion…' : 'Se connecter'}
            </button>
          </form>
        )}
      </section>

      {/* Liens rapides */}
      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => onNavigate('download')} className="om-btn om-btn-outline w-full justify-between">
          <span className="inline-flex items-center gap-2">
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Télécharger l’APK & PWA</span>
          </span>
        </button>
        <button type="button" onClick={() => onNavigate('legal')} className="om-btn om-btn-ghost w-full justify-start text-xs">
          Mentions légales et transparence
        </button>
      </div>
    </div>
  );
}
