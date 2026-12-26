import { useEffect, useState } from 'react';
import { Building2, CheckCircle2, Plus, User } from 'lucide-react';
import { v25Api, type OrganizationSummary } from './v25-api';

interface ClaimOrgPickerProps {
  facilityId: string | null;
  onBound?: (info: { scope: 'personal' | 'organization'; orgId?: string; orgName?: string; orgCode?: string }) => void;
}

export function ClaimOrgPicker({ facilityId, onBound }: ClaimOrgPickerProps) {
  const [scope, setScope] = useState<'personal' | 'organization'>('personal');
  const [orgs, setOrgs] = useState<OrganizationSummary[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [quickOrgName, setQuickOrgName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    void (async () => {
      const res = await v25Api.listOrganizations();
      if (res.ok && res.data) {
        setOrgs(res.data);
        if (res.data.length > 0) setSelectedOrgId(res.data[0].organization.id);
      }
      if (facilityId) {
        const existing = await v25Api.getFacilityOrgBinding(facilityId);
        if (existing.ok && existing.data) {
          setScope('organization');
          setSelectedOrgId(existing.data.organizationId);
          setNotice(`Lieu rattaché à ${existing.data.orgName} (${existing.data.orgCode}).`);
        }
      }
    })();
  }, [facilityId]);

  const handleBindExisting = async (orgId: string) => {
    if (!facilityId || !orgId) return;
    setBusy(true);
    setError('');
    const res = await v25Api.bindFacilityToOrganization(orgId, facilityId);
    setBusy(false);
    if (res.ok && res.data) {
      setNotice(`Lieu revendiqué pour ${res.data.orgName} (${res.data.orgCode}).`);
      onBound?.({ scope: 'organization', orgId: res.data.organizationId, orgName: res.data.orgName, orgCode: res.data.orgCode });
    } else {
      setError(res.error ?? 'Rattachement impossible.');
    }
  };

  const handleQuickCreateAndBind = async () => {
    if (!quickOrgName.trim()) return;
    setBusy(true);
    setError('');
    const created = await v25Api.createOrganization(quickOrgName.trim(), 'Créée lors de la revendication d’un lieu');
    if (!created.ok || !created.data?.organization) {
      setBusy(false);
      setError(created.error ?? 'Création impossible.');
      return;
    }
    const org = created.data.organization;
    if (facilityId) {
      await v25Api.bindFacilityToOrganization(org.id, facilityId);
    }
    setOrgs((prev) => [
      {
        organization: org,
        membership: { id: 'owner', role: 'owner', monthlySpendLimitMinor: null, status: 'active' },
        memberCount: 1,
        pendingInvites: [],
        recentLedger: [],
      },
      ...prev,
    ]);
    setSelectedOrgId(org.id);
    setQuickOrgName('');
    setNotice(`Organisation ${org.name} (${org.orgCode}) liée à ce lieu.`);
    setBusy(false);
    onBound?.({ scope: 'organization', orgId: org.id, orgName: org.name, orgCode: org.orgCode });
  };

  return (
    <div className="cardbox mt-8 v25-claim-org">
      <div className="eyebrow">Qui revendique ce lieu sur la carte ?</div>
      <div className="v25-workspace-pills mt-6">
        <button
          type="button"
          className={`v25-ws-pill${scope === 'personal' ? ' on' : ''}`}
          onClick={() => {
            setScope('personal');
            setNotice('');
            onBound?.({ scope: 'personal' });
          }}
        >
          <User size={13} /> À titre personnel
        </button>
        <button
          type="button"
          className={`v25-ws-pill${scope === 'organization' ? ' on' : ''}`}
          onClick={() => setScope('organization')}
        >
          <Building2 size={13} /> Pour une organisation
        </button>
      </div>

      {scope === 'organization' && (
        <div className="v25-form-stack mt-8">
          {orgs.length > 0 && (
            <div className="v25-invite-row">
              <select
                value={selectedOrgId}
                onChange={(e) => setSelectedOrgId(e.currentTarget.value)}
                aria-label="Choisir une organisation"
              >
                {orgs.map((o) => (
                  <option key={o.organization.id} value={o.organization.id}>
                    {o.organization.name} ({o.organization.orgCode})
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn ghost sm"
                disabled={busy || !selectedOrgId || !facilityId}
                onClick={() => void handleBindExisting(selectedOrgId)}
              >
                Lier ce lieu
              </button>
            </div>
          )}
          <div className="qrscan-manual">
            <input
              type="text"
              value={quickOrgName}
              onChange={(e) => setQuickOrgName(e.currentTarget.value)}
              placeholder="Ou créer une nouvelle organisation"
              maxLength={80}
            />
            <button
              type="button"
              className="btn sm"
              disabled={busy || !quickOrgName.trim()}
              onClick={() => void handleQuickCreateAndBind()}
            >
              <Plus size={14} /> Créer & lier
            </button>
          </div>
        </div>
      )}

      {notice && <p className="tiny v25-ok-line mt-6"><CheckCircle2 size={12} /> {notice}</p>}
      {error && <p className="sheet-alert mt-6" role="alert">{error}</p>}
    </div>
  );
}
