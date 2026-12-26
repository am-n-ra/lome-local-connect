import { useCallback, useEffect, useState } from 'react';
import { Building2, LogOut, Plus, ShieldCheck, UserPlus, Users, Wallet, X } from 'lucide-react';
import { v25Api, type OrganizationRole, type OrganizationSummary } from './v25-api';

interface OrganizationV13Props {
  onClose: () => void;
  activeOrgId: string | null;
  onSelectWorkspace: (orgId: string | null) => void;
}

const ROLE_LABELS: Record<OrganizationRole, string> = {
  owner: 'Propriétaire',
  admin: 'Admin org',
  manager: 'Gérant',
  qr_cashier: 'Caissier QR',
  catalogue_op: 'Opérateur catalogue',
};

export function OrganizationV13({ onClose, activeOrgId, onSelectWorkspace }: OrganizationV13Props) {
  const [orgs, setOrgs] = useState<OrganizationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Exclude<OrganizationRole, 'owner'>>('catalogue_op');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await v25Api.listOrganizations();
    if (res.ok && res.data) {
      setOrgs(res.data);
    } else if (!res.ok) {
      setError(res.error ?? 'Impossible de charger vos organisations.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setError('');
    setMessage('');
    const res = await v25Api.createOrganization(newName.trim(), newDesc.trim());
    if (res.ok && res.data?.organization) {
      setNewName('');
      setNewDesc('');
      setMessage(`Organisation créée : ${res.data.organization.orgCode}.`);
      onSelectWorkspace(res.data.organization.id);
      await refresh();
    } else {
      setError(res.error ?? 'Création impossible.');
    }
  };

  const handleJoin = async () => {
    if (!joinCode.trim()) return;
    setError('');
    setMessage('');
    const res = await v25Api.requestJoinOrganization(joinCode.trim().toUpperCase());
    if (res.ok) {
      setJoinCode('');
      setMessage('Demande d’adhésion envoyée aux responsables de l’organisation.');
      await refresh();
    } else {
      setError(res.error ?? 'Code introuvable.');
    }
  };

  const handleInvite = async (orgId: string) => {
    if (!inviteEmail.trim()) return;
    setError('');
    setMessage('');
    const res = await v25Api.inviteToOrganization(orgId, inviteEmail.trim(), inviteRole);
    if (res.ok) {
      setInviteEmail('');
      setMessage('Invitation enregistrée.');
      await refresh();
    } else {
      setError(res.error ?? 'Invitation impossible.');
    }
  };

  const handleLeave = async (orgId: string, name: string) => {
    setError('');
    setMessage('');
    const res = await v25Api.leaveOrganization(orgId);
    if (res.ok) {
      if (activeOrgId === orgId) onSelectWorkspace(null);
      setMessage(`Vous avez quitté ${name}. Son solde et ses lieux restent intacts.`);
      await refresh();
    } else {
      setError(res.error ?? 'Impossible de quitter cette organisation.');
    }
  };

  return (
    <section className="sheet h-mid" data-sheet="organizations" role="dialog" aria-modal="true" aria-label="Organisations et espaces de travail">
      <div className="handle" />
      <div className="sheet-head">
        <div>
          <div className="eyebrow">Espaces de travail isolés</div>
          <h1>Organisations</h1>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><X size={15} /></button>
      </div>

      <p className="sub">
        Votre espace personnel reste toujours séparé. Les crédits, emplacements et dépenses d’une organisation puisent uniquement dans son propre portefeuille.
      </p>

      {error && <p className="sheet-alert" role="alert">{error}</p>}
      {message && <p className="sheet-notice" role="status">{message}</p>}

      <div className="cardbox mt-8">
        <div className="eyebrow">Espace actif</div>
        <div className="v25-workspace-pills">
          <button
            type="button"
            className={`v25-ws-pill${activeOrgId === null ? ' on' : ''}`}
            onClick={() => onSelectWorkspace(null)}
          >
            Mon espace personnel
          </button>
          {orgs.map((item) => (
            <button
              key={item.organization.id}
              type="button"
              className={`v25-ws-pill${activeOrgId === item.organization.id ? ' on' : ''}`}
              onClick={() => onSelectWorkspace(item.organization.id)}
            >
              {item.organization.name} ({item.organization.orgCode})
            </button>
          ))}
        </div>
      </div>

      <div className="cardbox mt-10">
        <div className="eyebrow">Créer une organisation</div>
        <div className="v25-form-stack">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.currentTarget.value)}
            placeholder="Nom de l’entreprise ou du collectif"
            maxLength={80}
          />
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.currentTarget.value)}
            placeholder="Activité courte (optionnel)"
            maxLength={200}
          />
          <button type="button" className="btn sm" disabled={!newName.trim()} onClick={() => void handleCreate()}>
            <Plus size={14} /> Créer l’organisation
          </button>
        </div>
      </div>

      <div className="cardbox mt-10">
        <div className="eyebrow">Rejoindre par code ORG</div>
        <div className="qrscan-manual">
          <input
            type="text"
            className="mono-code"
            value={joinCode}
            onChange={(e) => setJoinCode(e.currentTarget.value.toUpperCase())}
            placeholder="Ex : ORG-84F2"
            maxLength={12}
          />
          <button type="button" className="btn ghost sm" disabled={joinCode.trim().length < 5} onClick={() => void handleJoin()}>
            <UserPlus size={14} /> Demander
          </button>
        </div>
      </div>

      {!loading && orgs.length > 0 && (
        <div className="v25-org-list mt-10">
          {orgs.map((item) => (
            <div className="cardbox" key={item.organization.id}>
              <div className="inline-row-between">
                <div className="v25-org-title">
                  <Building2 size={15} />
                  <b>{item.organization.name}</b>
                </div>
                <span className="status ok mono-code">{item.organization.orgCode}</span>
              </div>
              <div className="v25-org-meta tiny muted mt-6">
                <span><Users size={12} /> {item.memberCount} membre{item.memberCount > 1 ? 's' : ''}</span>
                <span><Wallet size={12} /> {item.organization.walletBalanceMinor.toLocaleString('fr-FR')} {item.organization.currency}</span>
                <span><ShieldCheck size={12} /> {ROLE_LABELS[item.membership.role]}</span>
              </div>

              {(item.membership.role === 'owner' || item.membership.role === 'admin' || item.membership.role === 'manager') && (
                <div className="v25-invite-row mt-8">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.currentTarget.value)}
                    placeholder="Email du membre"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.currentTarget.value as Exclude<OrganizationRole, 'owner'>)}
                    aria-label="Rôle du membre"
                  >
                    <option value="catalogue_op">Opérateur catalogue</option>
                    <option value="qr_cashier">Caissier QR</option>
                    <option value="manager">Gérant</option>
                    <option value="admin">Admin org</option>
                  </select>
                  <button type="button" className="btn ghost sm" onClick={() => void handleInvite(item.organization.id)}>
                    Inviter
                  </button>
                </div>
              )}

              {item.pendingInvites.length > 0 && (
                <p className="tiny muted mt-6">
                  {item.pendingInvites.length} invitation{item.pendingInvites.length > 1 ? 's' : ''} ou demande{item.pendingInvites.length > 1 ? 's' : ''} en attente.
                </p>
              )}

              {item.membership.role !== 'owner' && (
                <button
                  type="button"
                  className="btn ghost sm mt-8"
                  onClick={() => void handleLeave(item.organization.id, item.organization.name)}
                >
                  <LogOut size={13} /> Quitter cette organisation
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
