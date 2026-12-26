import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, UserX, RefreshCw, CheckCircle2, Archive, X, Eye, FileText, Search } from 'lucide-react';
import { getAuthToken } from '../auth';
import {
  getAdminConsole,
  getAdminDataLedger,
  getReviewQueue,
  getDemandSignals,
  listOfferReports,
  decideOfferReport,
  listAcquisitionObjectives,
  createAcquisitionObjective,
  setAcquisitionObjectiveState,
  createFieldVisit,
  getRoleManagementAccounts,
  listTeams,
  createTeam,
  inviteTeamMember,
  revokeTeamInvite,
  setTeamMemberStatus,
  listAdminAuditEvents,
  reconcileRecharges,
  reviewFacilityClaim,
  setManagedStaffRole,
  getAdminSellerActivationQueue,
  adminActivateSellerAccount,
  assignFacilityZone,
  fetchPrivateClaimEvidenceBlob,
} from './api';
import { Skeleton } from './Skeleton';
import { AdminImportConsole } from './AdminImportConsole';
import { OmniLogo } from './OmniLogo';
import { RoleGuideBanner } from './RoleGuideBanner';
import { detectInitialLocale, persistLocale, type AppLocale } from './i18n';
import type {
  AdminConsoleResult,
  AdminDataLedgerResult,
  DemandSignal,
  OfferReportOutcome,
  OfferReportQueueItem,
  AcquisitionObjective,
  ReviewOutcome,
  ReviewQueueItem,
  RoleManagementAccount,
  Team,
  TeamInvite,
  TeamMember,
} from './types';

type RbacPerspective = 'super_admin' | 'kyc' | 'moderation' | 'terrain' | 'support';
type AdminTab = 'queues' | 'team' | 'field' | 'market';
type QueueFilter = 'all' | 'kyc' | 'claim' | 'reports';

type LoadedEvidencePreview = {
  index: number;
  evidenceKind: string;
  objectUrl?: string;
  contentType?: string;
  error?: string;
};

type AdminV13Props = {
  onClose: () => void;
  onFocusFacility?: (latitude: number, longitude: number, key: string) => void;
};

type Toast = { kind: 'ok' | 'err'; text: string };

const EVIDENCE_KIND_LABEL: Record<string, string> = {
  identity: 'Pièce d’identité',
  company: 'Justificatif d’activité',
  location: 'Photo du lieu',
  utility_bill: 'Facture / adresse',
  manager_note: 'Attestation',
};

export function AdminV13({ onClose, onFocusFacility }: AdminV13Props) {
  const [locale, setLocale] = useState<AppLocale>(() => detectInitialLocale());
  const en = locale === 'en';
  const [consoleData, setConsoleData] = useState<AdminConsoleResult | null>(null);
  const [queue, setQueue] = useState<ReviewQueueItem[]>([]);
  const [demandSignals, setDemandSignals] = useState<DemandSignal[]>([]);
  const [reports, setReports] = useState<OfferReportQueueItem[]>([]);
  const [reportReasons, setReportReasons] = useState<Record<string, string>>({});
  const [reportBusy, setReportBusy] = useState<string | null>(null);
  const [objectives, setObjectives] = useState<AcquisitionObjective[]>([]);
  const [objectiveBusy, setObjectiveBusy] = useState<string | null>(null);
  const [audits, setAudits] = useState<Array<{ id: string; eventType: string; entityType: string; entityId: string; createdAt: string; facilityName: string | null }>>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unauthorized'>('loading');
  const [error, setError] = useState('');
  const [toast, setToast] = useState<Toast | null>(null);
  const [confirm, setConfirm] = useState<{ text: string; run: () => void } | null>(null);
  const [actingId, setActingId] = useState<string | null>(null);
  const [reconciling, setReconciling] = useState(false);
  const [roleAccounts, setRoleAccounts] = useState<RoleManagementAccount[]>([]);
  const [roleBusy, setRoleBusy] = useState<string | null>(null);
  const [roleDraft, setRoleDraft] = useState<{ accountId: string; role: 'operator' | 'reviewer'; desired: 'active' | 'revoked'; label: string } | null>(null);
  const [roleDraftText, setRoleDraftText] = useState('');
  const [sellerCandidates, setSellerCandidates] = useState<Array<{ accountId: string; authUserId: string; onboardingState: string; facilityCount: number; createdAt: string; suspended: boolean }>>([]);
  const [sellerActivationBusy, setSellerActivationBusy] = useState<string | null>(null);
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamInvites, setTeamInvites] = useState<TeamInvite[]>([]);
  const [teamDraft, setTeamDraft] = useState({ name: '', zone: '', description: '' });
  const [inviteDraft, setInviteDraft] = useState<{ teamId: string; email: string; roleInTeam: 'lead' | 'member' } | null>(null);
  const [teamBusy, setTeamBusy] = useState<string | null>(null);
  const [zoneDrafts, setZoneDrafts] = useState<Record<string, string>>({});
  const [zoneBusy, setZoneBusy] = useState<string | null>(null);
  const [rbacRole, setRbacRole] = useState<RbacPerspective>('super_admin');
  const [adminTab, setAdminTab] = useState<AdminTab>('queues');
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<Record<string, boolean>>({});
  const [loadingEvidenceId, setLoadingEvidenceId] = useState<string | null>(null);
  const [evidencePreviews, setEvidencePreviews] = useState<Record<string, LoadedEvidencePreview[]>>({});
  const createdUrlsRef = useRef<string[]>([]);
  const [dataGraph, setDataGraph] = useState<AdminDataLedgerResult | null>(null);

  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, []);

  const switchLocale = (next: AppLocale) => {
    setLocale(next);
    persistLocale(next);
  };

  const load = useCallback(async () => {
    setState('loading');
    setError('');
    try {
      const token = await getAuthToken();
      if (!token) { setState('unauthorized'); return; }
      const [consoleResult, queueResult, auditResult, roleResult, sellerActivationResult, teamResult, demandResult, reportResult, objectiveResult, graphResult] = await Promise.all([
        getAdminConsole({ token }),
        getReviewQueue({ token }),
        listAdminAuditEvents({ token, limit: 12 }),
        getRoleManagementAccounts({ token }),
        getAdminSellerActivationQueue({ token }),
        listTeams({ token }),
        getDemandSignals({ token }),
        listOfferReports({ token }),
        listAcquisitionObjectives({ token }),
        getAdminDataLedger({ token }).catch(() => null),
      ]);
      if (graphResult?.ok && graphResult.data) setDataGraph(graphResult.data);
      if (!consoleResult.ok || !consoleResult.data) {
        setState('unauthorized');
        setError(consoleResult.error?.message ?? 'Accès équipe non ouvert.');
        return;
      }
      setConsoleData(consoleResult.data);
      setQueue(queueResult.ok && queueResult.data ? queueResult.data.requests : []);
      setDemandSignals(demandResult.ok && demandResult.data && demandResult.data.authorized ? demandResult.data.signals : []);
      setReports(reportResult.ok && reportResult.data && reportResult.data.authorized ? reportResult.data.reports : []);
      setObjectives(objectiveResult.ok && objectiveResult.data && objectiveResult.data.authorized ? objectiveResult.data.objectives : []);
      setAudits(auditResult.ok && auditResult.data ? auditResult.data.events : []);
      setRoleAccounts(roleResult.ok && roleResult.data ? roleResult.data.accounts : []);
      setSellerCandidates(sellerActivationResult.ok && sellerActivationResult.data ? sellerActivationResult.data.candidates : []);
      if (teamResult.ok && teamResult.data) {
        setTeams(teamResult.data.teams ?? []);
        setTeamMembers(teamResult.data.members ?? []);
        setTeamInvites(teamResult.data.invites ?? []);
      } else {
        setTeams([]);
        setTeamMembers([]);
        setTeamInvites([]);
      }
      setState('ready');
    } catch (caught) {
      setState('error');
      setError(caught instanceof Error ? caught.message : 'Le centre de revue est indisponible.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggleEvidencePreview = useCallback(async (item: ReviewQueueItem) => {
    const id = item.requestId;
    if (expandedEvidenceIds[id]) {
      setExpandedEvidenceIds((prev) => ({ ...prev, [id]: false }));
      return;
    }
    setExpandedEvidenceIds((prev) => ({ ...prev, [id]: true }));
    if (evidencePreviews[id]) return;

    const count = Math.max(item.evidenceCount, item.evidenceItems?.length ?? 0);
    if (count === 0) return;

    setLoadingEvidenceId(id);
    try {
      const token = await getAuthToken();
      if (!token) {
        setEvidencePreviews((prev) => ({ ...prev, [id]: [{ index: 0, evidenceKind: 'identity', error: 'Session requise.' }] }));
        return;
      }
      const items = item.evidenceItems && item.evidenceItems.length > 0
        ? item.evidenceItems
        : Array.from({ length: count }, (_, idx) => ({ index: idx, evidenceKind: 'identity' }));

      const loaded: LoadedEvidencePreview[] = await Promise.all(
        items.map(async (ev) => {
          const res = await fetchPrivateClaimEvidenceBlob({
            token,
            facilityId: item.facilityId,
            requestId: item.requestId,
            index: ev.index,
          });
          if (!res.ok) {
            return { index: ev.index, evidenceKind: ev.evidenceKind, error: res.message };
          }
          createdUrlsRef.current.push(res.objectUrl);
          return {
            index: ev.index,
            evidenceKind: ev.evidenceKind,
            objectUrl: res.objectUrl,
            contentType: res.contentType,
          };
        }),
      );
      setEvidencePreviews((prev) => ({ ...prev, [id]: loaded }));
    } catch {
      setEvidencePreviews((prev) => ({ ...prev, [id]: [{ index: 0, evidenceKind: 'identity', error: 'Impossible de charger les pièces.' }] }));
    } finally {
      setLoadingEvidenceId(null);
    }
  }, [expandedEvidenceIds, evidencePreviews]);

  const filteredQueue = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return queue.filter((item) => {
      if (queueFilter === 'kyc' && !item.isSellerKyc) return false;
      if (queueFilter === 'claim' && item.isSellerKyc) return false;
      if (queueFilter === 'reports') return false;
      if (!q) return true;
      return (
        item.facilityName.toLowerCase().includes(q)
        || (item.zone ?? '').toLowerCase().includes(q)
        || (item.submittedPhone ?? '').toLowerCase().includes(q)
        || (item.submittedNote ?? '').toLowerCase().includes(q)
      );
    });
  }, [queue, queueFilter, queueSearch]);

  const filteredReports = useMemo(() => {
    if (queueFilter === 'kyc' || queueFilter === 'claim') return [];
    const q = queueSearch.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter((r) => (r.productName ?? '').toLowerCase().includes(q) || (r.detail ?? '').toLowerCase().includes(q));
  }, [reports, queueFilter, queueSearch]);

  const review = useCallback(async (requestId: string, outcome: ReviewOutcome, facilityName: string) => {
    setActingId(requestId);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await reviewFacilityClaim({ requestId, outcome, reason: 'Revue depuis la console équipe', token });
      if (result.ok) {
        setToast({ kind: 'ok', text: `${facilityName}: ${outcome === 'certified' ? 'certifiée' : outcome === 'rejected' ? 'rejetée' : 'preuve demandée'}.` });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Décision non enregistrée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Décision non enregistrée.' });
    } finally {
      setActingId(null);
    }
  }, [load]);

  const [tourBusy, setTourBusy] = useState<string | null>(null);
  const enqueueTour = useCallback(async (key: string, subjectType: 'verification' | 'claim' | 'offer_report', subjectId: string, label: string) => {
    setTourBusy(key);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await createFieldVisit({ token, subjectType, subjectId });
      if (result.ok && result.data) {
        setToast({ kind: 'ok', text: `${label} : en tournée.` });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Dossier non mis en tournée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Dossier non mis en tournée.' });
    } finally {
      setTourBusy(null);
    }
  }, [load]);

  const decideReport = useCallback(async (reportId: string, productName: string, outcome: OfferReportOutcome) => {
    const reason = (reportReasons[reportId] ?? '').trim();
    if (reason.length < 3) { setToast({ kind: 'err', text: 'Motivez la décision (3 lettres minimum).' }); return; }
    setReportBusy(reportId);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await decideOfferReport({ reportId, outcome, reason, token });
      if (result.ok && result.data) {
        const label = result.data.state === 'constate_infirme' ? 'infirmé' : result.data.state === 'constate_confirme' ? 'confirmé' : 'traité';
        setToast({ kind: 'ok', text: `${productName}: signalement ${label}.` });
        setReportReasons((d) => ({ ...d, [reportId]: '' }));
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Décision non enregistrée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Décision non enregistrée.' });
    } finally {
      setReportBusy(null);
    }
  }, [load, reportReasons]);

  const makeObjective = useCallback(async (query: string, seekers: number) => {
    setObjectiveBusy(query);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await createAcquisitionObjective({ token, query, seekersSnapshot: seekers });
      if (result.ok && result.data) {
        setToast({ kind: 'ok', text: result.data.duplicate ? 'Objectif déjà ouvert pour cette demande.' : `Objectif d’acquisition créé : ${query}.` });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Objectif non créé.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Objectif non créé.' });
    } finally {
      setObjectiveBusy(null);
    }
  }, [load]);

  const advanceObjective = useCallback(async (objectiveId: string, query: string, stateValue: AcquisitionObjective['state']) => {
    setObjectiveBusy(objectiveId);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await setAcquisitionObjectiveState({ objectiveId, state: stateValue, token });
      if (result.ok && result.data) {
        setToast({ kind: 'ok', text: `${query} : ${stateValue === 'recrute' ? 'en recrutement' : stateValue === 'clos' ? 'clos' : 'rouvert'}.` });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Objectif non mis à jour.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Objectif non mis à jour.' });
    } finally {
      setObjectiveBusy(null);
    }
  }, [load]);

  const assignZone = useCallback(async (facilityId: string, facilityName: string) => {
    const zone = (zoneDrafts[facilityId] ?? '').trim();
    setZoneBusy(facilityId);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await assignFacilityZone({ token, facilityId, zone: zone || null });
      if (result.ok && result.data) {
        const assignedZone = result.data.zone ?? '';
        setToast({ kind: 'ok', text: `${facilityName}: zone ${assignedZone || 'retirée'}.` });
        setZoneDrafts((d) => ({ ...d, [facilityId]: assignedZone }));
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Zone non assignée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Zone non assignée.' });
    } finally {
      setZoneBusy(null);
    }
  }, [load, zoneDrafts]);

  const reconcile = useCallback(async () => {
    setReconciling(true);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await reconcileRecharges({ token });
      if (result.ok && result.data) {
        const { rechecked, credited, skipped, errors } = result.data;
        const notApproved = skipped.filter((item) => item.reason === 'not_approved').length;
        const noRef = skipped.filter((item) => item.reason === 'missing_reference').length;
        const unchanged = skipped.length;
        const detail = [
          credited ? `${credited} confirmée(s)` : '',
          notApproved ? `${notApproved} pas encore approuvée(s)` : '',
          noRef ? `${noRef} sans référence` : '',
          unchanged - notApproved - noRef ? `${unchanged - notApproved - noRef} autre(s)` : '',
        ].filter(Boolean).join(' · ');
        setToast({ kind: 'ok', text: `Revérifié (${rechecked}): ${detail || 'aucune en attente.'}${errors.length ? ` · ${errors.length} erreurs` : ''}.` });
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Revérification impossible.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Revérification impossible.' });
    } finally {
      setReconciling(false);
      void load();
    }
  }, [load]);

  const confirmRoleComposer = useCallback(async () => {
    if (!roleDraft) return;
    const trimmed = roleDraftText.trim();
    if (!trimmed) { setToast({ kind: 'err', text: 'Un motif est requis pour cette action.' }); return; }
    const { accountId, role, desired, label } = roleDraft;
    setRoleBusy(`${accountId}:${role}:${desired}`);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await setManagedStaffRole({ token, accountId, role, status: desired, reason: trimmed });
      if (result.ok) {
        setToast({ kind: 'ok', text: `${label} ${desired === 'active' ? 'ajouté' : 'révoqué'} : ${role}.` });
        setRoleDraft(null);
        setRoleDraftText('');
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Changement de rôle non enregistré.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Changement de rôle non enregistré.' });
    } finally {
      setRoleBusy(null);
    }
  }, [load, roleDraft, roleDraftText]);

  const cancelRoleComposer = useCallback(() => {
    setRoleDraft(null);
    setRoleDraftText('');
  }, []);

  const openRoleComposer = useCallback((accountId: string, role: 'operator' | 'reviewer', desired: 'active' | 'revoked') => {
    setRoleDraft({ accountId, role, desired, label: roleLabel(role) });
    setRoleDraftText('');
  }, []);

  const activateSeller = useCallback(async (candidate: { accountId: string }) => {
    setSellerActivationBusy(candidate.accountId);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await adminActivateSellerAccount({ token, accountId: candidate.accountId });
      if (result.ok) {
        setToast({ kind: 'ok', text: 'Compte vendeur activé. Le sélecteur de rôle montrera Vendeur.' });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Activation non enregistrée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Activation non enregistrée.' });
    } finally {
      setSellerActivationBusy(null);
    }
  }, [load]);

  const submitTeamCreate = useCallback(async () => {
    const name = teamDraft.name.trim();
    if (name.length < 1) { setToast({ kind: 'err', text: 'Un nom est requis pour le groupe.' }); return; }
    setTeamBusy('create');
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await createTeam({ token, name, zone: teamDraft.zone.trim() || null, description: teamDraft.description.trim() || null });
      if (result.ok) {
        setToast({ kind: 'ok', text: 'Équipe créée.' });
        setTeamDraft({ name: '', zone: '', description: '' });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Équipe non créée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Équipe non créée.' });
    } finally {
      setTeamBusy(null);
    }
  }, [teamDraft, load]);

  const submitTeamInvite = useCallback(async (teamId: string) => {
    if (!inviteDraft || inviteDraft.teamId !== teamId) return;
    const email = inviteDraft.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setToast({ kind: 'err', text: 'Adresse e-mail invalide.' }); return; }
    setTeamBusy(`invite:${teamId}`);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await inviteTeamMember({ token, teamId, email, roleInTeam: inviteDraft.roleInTeam });
      if (result.ok) {
        setToast({ kind: 'ok', text: `Invitation envoyée à ${email}.` });
        setInviteDraft(null);
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Invitation non envoyée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Invitation non envoyée.' });
    } finally {
      setTeamBusy(null);
    }
  }, [inviteDraft, load]);

  const performTeamInviteRevoke = useCallback(async (invite: TeamInvite) => {
    setTeamBusy(`revoke:${invite.id}`);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await revokeTeamInvite({ token, inviteId: invite.id, reason: `Révocation invitation ${invite.email}` });
      if (result.ok) {
        setToast({ kind: 'ok', text: 'Invitation révoquée.' });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Révocation non enregistrée.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Révocation non enregistrée.' });
    } finally {
      setTeamBusy(null);
    }
  }, [load]);

  const submitTeamInviteRevoke = useCallback((invite: TeamInvite) => {
    setConfirm({ text: `Révoquer l'invitation de ${invite.email} ?`, run: () => { void performTeamInviteRevoke(invite); } });
  }, [performTeamInviteRevoke]);

  const performTeamMemberStatus = useCallback(async (member: TeamMember, status: 'active' | 'revoked') => {
    setTeamBusy(`member:${member.id}`);
    setToast(null);
    try {
      const token = await getAuthToken();
      if (!token) { setToast({ kind: 'err', text: 'Session requise.' }); return; }
      const result = await setTeamMemberStatus({
        token,
        teamId: member.teamId,
        accountId: member.accountId,
        roleInTeam: member.roleInTeam,
        status,
        reason: status === 'revoked' ? `Retrait manuel de ${member.authUserId || member.accountId}` : `Réactivation de ${member.authUserId || member.accountId}`,
      });
      if (result.ok) {
        setToast({ kind: 'ok', text: status === 'revoked' ? 'Membre retiré de l’équipe.' : 'Membre réactivé.' });
        void load();
      } else {
        setToast({ kind: 'err', text: result.error?.message ?? 'Changement non enregistré.' });
      }
    } catch (caught) {
      setToast({ kind: 'err', text: caught instanceof Error ? caught.message : 'Changement non enregistré.' });
    } finally {
      setTeamBusy(null);
    }
  }, [load]);

  const submitTeamMemberStatus = useCallback((member: TeamMember, status: 'active' | 'revoked') => {
    if (status === 'revoked') {
      setConfirm({ text: `Retirer ${member.authUserId || member.accountId} de l'équipe ?`, run: () => { void performTeamMemberStatus(member, status); } });
    } else {
      void performTeamMemberStatus(member, status);
    }
  }, [performTeamMemberStatus]);

  const roleLabel = (role: string) => role === 'operator' ? 'Opérateur' : role === 'reviewer' ? 'Réviseur' : role === 'admin' ? 'Admin' : role === 'seller' ? 'Vendeur' : 'Acheteur';
  const roleChip = (account: RoleManagementAccount, role: 'operator' | 'reviewer', desired: 'active' | 'revoked') => {
    const active = account.roles.includes(role);
    const relevant = desired === 'active' ? !active : active;
    return (
      <button
        className="chip"
        type="button"
        disabled={roleBusy !== null || !relevant}
        onClick={() => openRoleComposer(account.accountId, role, desired)}
        aria-pressed={active}
      >
        {desired === 'active' ? '+' : '−'} {roleLabel(role)}
      </button>
    );
  };

  return (
    <section className="sheet h-mid" data-sheet="admin" role="region" aria-label="Espace équipe">
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={28} />
          <div>
            <div className="eyebrow">{en ? 'Operations & trust' : 'Pilotage équipe'}</div>
            <h1>{en ? 'Omni Console' : 'Console Omni'}</h1>
          </div>
        </div>
        <div className="inline-row-gap">
          <div className="seg-buttons-tight" role="group" aria-label={en ? 'Language' : 'Langue'}>
            <button type="button" className={locale === 'fr' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'fr'} onClick={() => switchLocale('fr')}>FR</button>
            <button type="button" className={locale === 'en' ? 'btn sm btn-xs-auto' : 'btn ghost sm btn-xs-auto'} aria-pressed={locale === 'en'} onClick={() => switchLocale('en')}>EN</button>
          </div>
          <span className="status ink">Admin</span>
          <button type="button" className="sheet-close" onClick={onClose} aria-label={en ? 'Close' : 'Fermer'}><X size={15} /></button>
        </div>
      </div>
      <RoleGuideBanner role="admin" />
      <div className="rbac-strip" role="tablist" aria-label="Rôles équipe">
        {([
          ['super_admin', 'Super Admin'],
          ['kyc', 'KYC'],
          ['moderation', en ? 'Moderation' : 'Modération'],
          ['terrain', en ? 'Field' : 'Terrain'],
          ['support', 'Support'],
        ] as Array<[RbacPerspective, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={rbacRole === key}
            className={`status ${rbacRole === key ? 'ink' : 'gray'}`}
            onClick={() => setRbacRole(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {rbacRole === 'support' && (
        <p className="sheet-notice" role="status">
          {en
            ? 'Support view: consultation only for incident tracking.'
            : 'Mode consultation Support : lecture seule et suivi des incidents.'}
        </p>
      )}
      {state === 'loading' && <Skeleton variant="pitem" count={4} />}
      {state === 'unauthorized' && <p className="sub" role="alert">{error || 'Accès équipe non ouvert pour cette session.'}</p>}
      {state === 'error' && (
        <div role="alert">
          <p className="sub">{error}</p>
          <button className="btn ghost sm btn-auto mt-6" onClick={() => void load()}><RefreshCw size={14} /> {en ? 'Retry' : 'Réessayer'}</button>
        </div>
      )}
      {state === 'ready' && consoleData && (
        <>
          <div className="editorial-banner mt-8">
            <div className="editorial-banner-head">
              <span className="gold-pill-badge">{en ? 'Trust & Control' : 'Contrôle & Confiance Omni'}</span>
              <span className="gold-pill-badge">k-anonymat ≥ {dataGraph?.kThreshold ?? 5}</span>
            </div>
            <div className="editorial-banner-title">
              {en ? 'Verification, quality & field moderation' : 'Pilotage qualité, confiance & modération'}
            </div>
            <p className="tiny muted">
              {en
                ? 'Every identity dossier review, report resolution and field inspection is permanently logged.'
                : 'Chaque validation de dossier, modération d’annonce ou mission terrain est tracée en journal d’audit.'}
            </p>
          </div>

          <div className="stat">
            <div className="tile"><small>{en ? 'Signups' : 'Créations'}</small><strong className="tabular">{consoleData.pendingActivations}</strong></div>
            <div className="tile"><small>{en ? 'Dossiers' : 'Dossiers'}</small><strong className="tabular">{consoleData.pendingClaims}</strong></div>
            <div className="tile"><small>{en ? 'Reports' : 'Signalements'}</small><strong className="tabular">{consoleData.pendingReports}</strong></div>
            <div className="tile"><small>{en ? 'Audits today' : 'Audit aujourd’hui'}</small><strong className="tabular">{consoleData.auditEventsToday}</strong></div>
          </div>

          <div className="workspace-tabs" role="tablist" aria-label="Onglets administration">
            <button type="button" role="tab" aria-selected={adminTab === 'queues'} className={`workspace-tab${adminTab === 'queues' ? ' active' : ''}`} onClick={() => setAdminTab('queues')}>{en ? 'Queues & Cases' : 'Files & Dossiers'}</button>
            <button type="button" role="tab" aria-selected={adminTab === 'team'} className={`workspace-tab${adminTab === 'team' ? ' active' : ''}`} onClick={() => setAdminTab('team')}>{en ? 'Team & Roles' : 'Équipe & Rôles'}</button>
            <button type="button" role="tab" aria-selected={adminTab === 'field'} className={`workspace-tab${adminTab === 'field' ? ' active' : ''}`} onClick={() => setAdminTab('field')}>{en ? 'Tours & Import' : 'Tournées & Import'}</button>
            <button type="button" role="tab" aria-selected={adminTab === 'market'} className={`workspace-tab${adminTab === 'market' ? ' active' : ''}`} onClick={() => setAdminTab('market')}>{en ? 'Market & Audit' : 'Marché & Audit'}</button>
          </div>

          {confirm && (
            <div className="cardbox mt-8" role="alertdialog" aria-label="Confirmation">
              <p className="sub">{confirm.text}</p>
              <div className="btnrow mt-6">
                <button className="btn ghost sm" type="button" onClick={() => setConfirm(null)}>{en ? 'Cancel' : 'Annuler'}</button>
                <button className="btn sm" type="button" onClick={() => { const run = confirm.run; setConfirm(null); run(); }}>{en ? 'Confirm' : 'Confirmer'}</button>
              </div>
            </div>
          )}
          {toast && <p className="sheet-notice" role="status">{toast.text}</p>}

          {adminTab === 'queues' && (
            <>
              <div className="cardbox mt-8">
                <div className="inline-row-between">
                  <div>
                    <b>{en ? 'Balance recharges' : 'Recharges portefeuille'}</b>
                    <br />
                    <span className="tiny muted">{en ? 'Recheck pending top-ups' : 'Re-vérifier les recharges en attente'}</span>
                  </div>
                  <button className="btn sm btn-auto" type="button" disabled={reconciling || rbacRole === 'support'} onClick={() => void reconcile()}><RefreshCw size={14} /> {reconciling ? 'Vérification…' : 'Re-vérifier'}</button>
                </div>
              </div>

              <div className="admin-filter-row mt-8">
                <div className="fld flex-1-fld">
                  <Search size={14} aria-hidden="true" />
                  <input
                    value={queueSearch}
                    onChange={(e) => setQueueSearch(e.target.value)}
                    placeholder={en ? 'Filter by name, phone or zone…' : 'Filtrer par lieu, téléphone ou zone…'}
                    aria-label={en ? 'Filter queue' : 'Filtrer la file'}
                  />
                </div>
                <div className="chips mt-6" role="group" aria-label={en ? 'Queue filter' : 'Filtre de file'}>
                  {([
                    ['all', en ? 'All' : 'Tout'],
                    ['kyc', en ? 'Merchant KYC' : 'KYC Vendeur'],
                    ['claim', en ? 'Revendications' : 'Revendications'],
                    ['reports', en ? 'Reports' : 'Signalements'],
                  ] as Array<[QueueFilter, string]>).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className={`chip${queueFilter === k ? ' active' : ''}`}
                      aria-pressed={queueFilter === k}
                      onClick={() => setQueueFilter(k)}
                    >
                      <span className="dot" />{lbl}
                    </button>
                  ))}
                </div>
              </div>

              {queueFilter !== 'reports' && filteredQueue.length === 0 && (
                <p className="sub mt-8">{en ? 'No pending dossiers for this filter.' : 'Aucun dossier en attente pour ce filtre.'}</p>
              )}

              {filteredQueue.map((item) => {
                const expanded = !!expandedEvidenceIds[item.requestId];
                const previews = evidencePreviews[item.requestId];
                const loadingEv = loadingEvidenceId === item.requestId;
                return (
                  <div className="cardbox mt-8" key={item.requestId}>
                    <div className="inline-action-row">
                      <div>
                        <b>{item.facilityName}</b>
                        <div className="inline-row-gap mt-2">
                          <span className={`status ${item.isSellerKyc ? 'ok' : 'ink'}`}>
                            {item.isSellerKyc ? 'KYC Vendeur' : 'Revendication'}
                          </span>
                          <span className="tiny muted tabular">
                            {item.evidenceCount} pièce{item.evidenceCount === 1 ? '' : 's'}
                          </span>
                        </div>
                        {item.submittedPhone && (
                          <div className="tiny mt-4">Tél. déclaré : <b>{item.submittedPhone}</b></div>
                        )}
                        {item.submittedNote && (
                          <div className="tiny muted mt-2">Note : {item.submittedNote}</div>
                        )}
                      </div>
                      <span className="status ink">À valider</span>
                    </div>

                    <div className="btnrow mt-6">
                      {item.evidenceCount > 0 && (
                        <button
                          type="button"
                          className="btn ghost sm btn-auto"
                          onClick={() => void toggleEvidencePreview(item)}
                        >
                          <Eye size={13} /> {expanded ? (en ? 'Hide documents' : 'Masquer les pièces') : `${en ? 'View documents' : 'Voir les pièces'} (${item.evidenceCount})`}
                        </button>
                      )}
                      {(onFocusFacility && item.latitude && item.longitude) && (
                        <button
                          type="button"
                          className="btn ghost sm btn-auto"
                          onClick={() => onFocusFacility(item.latitude, item.longitude, `review-${item.requestId}`)}
                        >
                          <ShieldCheck size={13} /> {en ? 'Locate' : 'Voir sur la carte'}
                        </button>
                      )}
                    </div>

                    {expanded && (
                      <div className="evidence-gallery mt-8">
                        {loadingEv && <Skeleton variant="pitem" count={2} />}
                        {!loadingEv && previews && previews.map((ev) => (
                          <div className="evidence-thumb" key={`${item.requestId}-${ev.index}`}>
                            <span className="tiny muted block mb-4">
                              {EVIDENCE_KIND_LABEL[ev.evidenceKind] ?? ev.evidenceKind}
                            </span>
                            {ev.error ? (
                              <span className="tiny muted">{ev.error}</span>
                            ) : ev.objectUrl && ev.contentType?.startsWith('image/') ? (
                              <a href={ev.objectUrl} target="_blank" rel="noopener noreferrer" title="Ouvrir en grand">
                                <img src={ev.objectUrl} alt={`${item.facilityName} - ${ev.evidenceKind}`} className="evidence-thumb-img" />
                              </a>
                            ) : ev.objectUrl ? (
                              <a href={ev.objectUrl} target="_blank" rel="noopener noreferrer" className="btn ghost sm btn-auto">
                                <FileText size={13} /> Ouvrir PDF
                              </a>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="inline-field-row">
                      <input
                        className="fld"
                        type="text"
                        value={zoneDrafts[item.facilityId] ?? item.zone ?? ''}
                        onChange={(e) => setZoneDrafts((d) => ({ ...d, [item.facilityId]: e.target.value }))}
                        placeholder="Zone de mission (ex. Lomé Est)"
                        aria-label={`Zone de ${item.facilityName}`}
                      />
                      <button
                        className="btn ghost sm btn-auto"
                        type="button"
                        disabled={zoneBusy === item.facilityId}
                        onClick={() => void assignZone(item.facilityId, item.facilityName)}
                      >
                        {zoneBusy === item.facilityId ? '…' : 'Zone'}
                      </button>
                    </div>
                    <div className="btnrow mt-8">
                      <button className="btn sm" disabled={actingId === item.requestId || rbacRole === 'support'} onClick={() => void review(item.requestId, 'certified', item.facilityName)}><CheckCircle2 size={14} /> {en ? 'Approve' : 'Valider palier'}</button>
                      <button className="btn ghost sm" disabled={actingId === item.requestId || rbacRole === 'support'} onClick={() => void review(item.requestId, 'needs_more_evidence', item.facilityName)}><Archive size={14} /> Preuve</button>
                      <button className="btn ghost sm" disabled={actingId === item.requestId || rbacRole === 'support'} onClick={() => void review(item.requestId, 'rejected', item.facilityName)}>{en ? 'Reject' : 'Rétrograder'}</button>
                      <button className="btn ghost sm" type="button" disabled={tourBusy === item.requestId || rbacRole === 'support'} onClick={() => void enqueueTour(item.requestId, item.state === 'claim' ? 'claim' : 'verification', item.facilityId, item.facilityName)}>{tourBusy === item.requestId ? '…' : 'Mettre en tournée'}</button>
                    </div>
                  </div>
                );
              })}

              {(queueFilter === 'all' || queueFilter === 'reports') && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Contrôles d’offres &amp; publicités</div>
                  {filteredReports.length === 0 && <p className="tiny muted">Aucun signalement en attente.</p>}
                  {filteredReports.map((report) => (
                    <div className="cardbox mt-6" key={report.id}>
                      <div className="inline-row-between">
                        <div>
                          <b>{report.productName || 'Offre'}</b>
                          <br />
                          <span className="tiny muted">{report.motif === 'prix_trompeur' ? 'Prix trompeur' : report.motif === 'visuel_non_conforme' ? 'Visuel ne correspond pas' : 'Indisponible en réalité'}{report.detail ? ` · ${report.detail}` : ''}</span>
                        </div>
                        <span className="status ink">{report.state === 'nouveau' ? 'À contrôler' : report.state === 'constate_infirme' ? 'Infirmé' : report.state === 'constate_confirme' ? 'Confirmé' : 'Traité'}</span>
                      </div>
                      {report.state !== 'traite' && (
                        <>
                          <div className="inline-field-row">
                            <input className="fld flex-1-fld" type="text" value={reportReasons[report.id] ?? ''} onChange={(e) => setReportReasons((d) => ({ ...d, [report.id]: e.target.value }))} placeholder="Motif de la décision (constat…)" aria-label={`Motif pour ${report.productName || 'cette offre'}`} />
                          </div>
                          <div className="btnrow mt-6">
                            <button className="btn ghost sm" disabled={reportBusy === report.id || rbacRole === 'support'} onClick={() => void decideReport(report.id, report.productName || 'Offre', 'constate_infirme')}>Infirmer</button>
                            <button className="btn ghost sm" disabled={reportBusy === report.id || rbacRole === 'support'} onClick={() => void decideReport(report.id, report.productName || 'Offre', 'constate_confirme')}>Confirmer</button>
                            <button className="btn sm" disabled={reportBusy === report.id || rbacRole === 'support'} onClick={() => void decideReport(report.id, report.productName || 'Offre', 'traite')}>Traiter</button>
                            <button className="btn ghost sm" type="button" disabled={tourBusy === report.id || rbacRole === 'support'} onClick={() => void enqueueTour(report.id, 'offer_report', report.productId, report.productName || 'Offre')}>{tourBusy === report.id ? '…' : 'Mettre en tournée'}</button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {adminTab === 'team' && (
            <>
              {roleAccounts.length > 0 && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Équipe · Rôles</div>
                  <p className="tiny muted mb-6">Octroyer ou révoquer les rôles Opérateur / Réviseur (motif obligatoire, journalisé).</p>
                  {roleAccounts.map((account) => (
                    <div className="kv admin-role-kv" key={account.accountId}>
                      <span>
                        <b>{account.name || account.email || (account.onboardingState === 'seller_ready' ? 'Vendeur prêt' : 'Compte')}</b>
                        {account.name && account.email && <span className="tiny muted"> · {account.email}</span>}
                        {!account.name && account.email && (
                          <>
                            <br />
                            <span className="tiny">{account.email}</span>
                          </>
                        )}
                        <br />
                        <span className="tiny muted">{account.suspended ? 'Suspendu' : 'Actif'} · {account.facilityCount} facilité{account.facilityCount === 1 ? '' : 's'} · {account.onboardingState === 'seller_ready' ? 'Vendeur prêt' : 'Compte'}</span>
                      </span>
                      <span className="btnrow admin-btnrow-tight">
                        {!account.roles.includes('operator') && roleChip(account, 'operator', 'active')}
                        {account.roles.includes('operator') && roleChip(account, 'operator', 'revoked')}
                        {!account.roles.includes('reviewer') && roleChip(account, 'reviewer', 'active')}
                        {account.roles.includes('reviewer') && roleChip(account, 'reviewer', 'revoked')}
                      </span>
                      {roleDraft?.accountId === account.accountId && (
                        <div className="admin-role-composer">
                          <input
                            className="fld"
                            type="text"
                            value={roleDraftText}
                            onChange={(e) => setRoleDraftText(e.target.value)}
                            placeholder={`${roleDraft?.desired === 'active' ? 'Octroi' : 'Révocation'} · motif audité`}
                            disabled={roleBusy !== null}
                            onKeyDown={(e) => { if (e.key === 'Enter') void confirmRoleComposer(); }}
                          />
                          <button className="btn sm" type="button" disabled={roleBusy !== null} onClick={() => void confirmRoleComposer()}>Confirmer</button>
                          <button className="btn ghost sm" type="button" disabled={roleBusy !== null} onClick={cancelRoleComposer}>Annuler</button>
                          {roleBusy !== null && <span className="tiny muted">Enregistrement…</span>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {sellerCandidates.length > 0 && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Activation vendeurs</div>
                  <p className="tiny muted mb-6">Comptes avec une facilité prête à être activés comme vendeur. L'activation suit la certification.</p>
                  {sellerCandidates.map((candidate) => (
                    <div className="kv" key={candidate.accountId}>
                      <span>
                        <b>{candidate.suspended ? 'Suspendu' : 'Vendeur candidat'}</b>
                        <br />
                        <span className="tiny muted">{candidate.facilityCount} facilité{candidate.facilityCount === 1 ? '' : 's'} · {new Date(candidate.createdAt).toLocaleDateString('fr-FR')}</span>
                      </span>
                      <button
                        className="btn sm"
                        type="button"
                        disabled={sellerActivationBusy !== null || candidate.suspended || rbacRole === 'support'}
                        onClick={() => void activateSeller(candidate)}
                      >
                        {sellerActivationBusy === candidate.accountId ? 'Activation…' : 'Rendre vendeur'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="cardbox mt-8">
                <div className="eyebrow">Équipe · Groupes</div>
                <p className="tiny muted mb-6">Créer des groupes de travail, inviter des comptes et organiser la zone (motif audité pour tout changement).</p>
                <div className="form-stack mb-6">
                  <input className="fld" type="text" value={teamDraft.name} onChange={(e) => setTeamDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Nom de l’équipe (ex. Lomé Est)" disabled={teamBusy !== null} />
                  <input className="fld" type="text" value={teamDraft.zone} onChange={(e) => setTeamDraft((d) => ({ ...d, zone: e.target.value }))} placeholder="Zone (optionnel)" disabled={teamBusy !== null} />
                  <input className="fld" type="text" value={teamDraft.description} onChange={(e) => setTeamDraft((d) => ({ ...d, description: e.target.value }))} placeholder="Description (optionnel)" disabled={teamBusy !== null} />
                </div>
                <button className="btn sm" type="button" disabled={teamBusy !== null || rbacRole === 'support'} onClick={() => void submitTeamCreate()}>{teamBusy === 'create' ? 'Création…' : 'Créer le groupe'}</button>
                {teams.length === 0 && teamBusy !== 'create' && <p className="tiny muted mt-6">Aucun groupe créé pour le moment.</p>}
                {teams.map((team) => {
                  const members = teamMembers.filter((m) => m.teamId === team.id);
                  const invites = teamInvites.filter((i) => i.teamId === team.id && i.status === 'pending');
                  return (
                    <div key={team.id} className="nested-card">
                      <div className="inline-action-row">
                        <div>
                          <b>{team.name}</b>
                          <br />
                          <span className="tiny muted tabular">{team.zone || 'Pas de zone'} · {team.memberCount} membre{team.memberCount === 1 ? '' : 's'} {new Date(team.createdAt).toLocaleDateString('fr-FR')}</span>
                        </div>
                        {team.description && <span className="tiny muted">{team.description}</span>}
                      </div>
                      {members.length > 0 && (
                        <div className="admin-sublist">
                          {members.map((member) => (
                            <div className="kv admin-subkv" key={member.id}>
                              <span className="tiny">
                                {member.authUserId || member.accountId} <span className="muted">· {member.roleInTeam === 'lead' ? 'Responsable' : 'Membre'} {member.status === 'revoked' ? '· retiré' : ''}</span>
                              </span>
                              {member.status === 'active' && (
                                <button className="btn ghost sm btn-xs-auto" type="button" disabled={teamBusy !== null} onClick={() => void submitTeamMemberStatus(member, 'revoked')}>Retirer</button>
                              )}
                              {member.status === 'revoked' && (
                                <button className="btn ghost sm btn-xs-auto" type="button" disabled={teamBusy !== null} onClick={() => void submitTeamMemberStatus(member, 'active')}>Réactiver</button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {invites.length > 0 && (
                        <div className="admin-sublist">
                          {invites.map((invite) => (
                            <div className="kv admin-subkv" key={invite.id}>
                              <span className="tiny">Invitation · <b>{invite.email}</b> <span className="muted">· {invite.roleInTeam === 'lead' ? 'Responsable' : 'Membre'}</span></span>
                              <button className="btn ghost sm btn-xs-auto" type="button" disabled={teamBusy !== null} onClick={() => void submitTeamInviteRevoke(invite)}>Révoquer</button>
                            </div>
                          ))}
                        </div>
                      )}
                      <button className="btn ghost sm btn-auto mt-6" type="button" disabled={teamBusy !== null} onClick={() => { setInviteDraft(inviteDraft?.teamId === team.id ? null : { teamId: team.id, email: '', roleInTeam: 'member' }); }}>
                        {inviteDraft?.teamId === team.id ? 'Fermer l’invitation' : '+ Inviter un compte'}
                      </button>
                      {inviteDraft && inviteDraft.teamId === team.id && (
                        <div className="inline-field-row">
                          <input className="fld" type="text" value={inviteDraft.email} onChange={(e) => setInviteDraft((d) => (d ? { ...d, email: e.target.value } : d))} placeholder="email@exemple.com" disabled={teamBusy !== null} />
                          <select className="fld" value={inviteDraft.roleInTeam} onChange={(e) => setInviteDraft((d) => (d ? { ...d, roleInTeam: e.target.value === 'lead' ? 'lead' : 'member' } : d))} disabled={teamBusy !== null}>
                            <option value="member">Membre</option>
                            <option value="lead">Responsable</option>
                          </select>
                          <button className="btn sm btn-auto" type="button" disabled={teamBusy !== null} onClick={() => void submitTeamInvite(team.id)}>Envoyer</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {adminTab === 'field' && (
            <>
              <div className="avail-honest-box mt-8">
                <div className="avail-honest-head">
                  <strong>Discipline terrain &amp; double QR</strong>
                  <span className="gold-pill-badge">Terrain Lomé</span>
                </div>
                <p className="avail-honest-copy">Les opérateurs vérifient sur place l’affichage du QR du lieu et le bon usage du code de commande (retrait ou livraison), sans modifier les paliers directement.</p>
              </div>
              <AdminImportConsole />
            </>
          )}

          {adminTab === 'market' && (
            <>
              {dataGraph && dataGraph.rows.length > 0 && (
                <div className="cardbox mt-8">
                  <div className="inline-row-between">
                    <div>
                      <div className="eyebrow">Vue agrégée du commerce (seuil ≥ {dataGraph.kThreshold})</div>
                      <b className="tiny">Qui · Quoi · Quand · Où · Combien</b>
                    </div>
                    <span className="status ok tabular">{dataGraph.rows.length} cohortes</span>
                  </div>
                  <div className="compare-scroll mt-6">
                    <table className="ledger-table" aria-label="Graphe anonymisé">
                      <thead>
                        <tr>
                          <th>Qui</th>
                          <th>Quoi</th>
                          <th>Quand</th>
                          <th>Où</th>
                          <th>Combien</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dataGraph.rows.slice(0, 6).map((row, idx) => (
                          <tr key={`${row.qui}-${row.quoi}-${idx}`}>
                            <td>{row.qui}</td>
                            <td>{row.quoi}</td>
                            <td>{row.quand}</td>
                            <td>{row.ou}</td>
                            <td className="tabular">{row.combien}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              <div className="cardbox mt-8">
                <div className="eyebrow">Demande du marché · ce que Lomé cherche sans trouver</div>
                {demandSignals.length === 0 && <p className="tiny muted">Aucun vide signalé pour le moment.</p>}
                {demandSignals.slice(0, 10).map((signal) => (
                  <div className="kv" key={signal.query}>
                    <span>{signal.query}</span>
                    <b className="tabular">{signal.seekers} chercheur{signal.seekers === 1 ? '' : 's'}</b>
                  </div>
                ))}
                {demandSignals.length > 0 && (
                  <div className="btnrow mt-6">
                    <span className="tiny muted">Recruter l’offre manquante :</span>
                  </div>
                )}
                {demandSignals.slice(0, 5).map((signal) => (
                  <div className="inline-row-between mt-4" key={`obj-${signal.query}`}>
                    <span className="tiny">« {signal.query} »</span>
                    <button className="btn ghost sm btn-xs-auto" type="button" disabled={objectiveBusy === signal.query} onClick={() => void makeObjective(signal.query, signal.seekers)}>{objectiveBusy === signal.query ? '…' : 'En faire un objectif'}</button>
                  </div>
                ))}
              </div>
              <div className="cardbox mt-8">
                <div className="eyebrow">Objectifs d’acquisition · recruter l’offre manquante</div>
                {objectives.length === 0 && <p className="tiny muted">Aucun objectif ouvert.</p>}
                {objectives.map((objective) => (
                  <div className="kv" key={objective.id}>
                    <span className="tabular">« {objective.query} »{objective.zone ? ` · ${objective.zone}` : ''} · {objective.seekersSnapshot} chercheur{objective.seekersSnapshot === 1 ? '' : 's'} · {objective.state === 'ouvert' ? 'Ouvert' : objective.state === 'recrute' ? 'En recrutement' : 'Clos'}</span>
                    <b>
                      {objective.state === 'ouvert' && <button className="btn ghost sm btn-xs-auto" type="button" disabled={objectiveBusy === objective.id} onClick={() => void advanceObjective(objective.id, objective.query, 'recrute')}>Recruter</button>}
                      {objective.state === 'recrute' && <button className="btn ghost sm btn-xs-auto" type="button" disabled={objectiveBusy === objective.id} onClick={() => void advanceObjective(objective.id, objective.query, 'clos')}>Clore</button>}
                      {objective.state === 'clos' && <button className="btn ghost sm btn-xs-auto" type="button" disabled={objectiveBusy === objective.id} onClick={() => void advanceObjective(objective.id, objective.query, 'ouvert')}>Rouvrir</button>}
                    </b>
                  </div>
                ))}
              </div>
              {audits.length > 0 && (
                <div className="cardbox mt-8">
                  <div className="eyebrow">Audit récent</div>
                  {audits.slice(0, 4).map((event) => (
                    <div className="kv" key={event.id}>
                      <span>{event.facilityName ?? event.entityType}</span>
                      <b className="mono-code">{event.eventType}</b>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          <p className="tiny muted text-center mt-8">Le compteur de ventes ne se modifie pas ici. Chaque décision est motivée &amp; auditée.</p>
          <div className="btnrow mt-8">
            <button className="btn ghost sm" type="button" onClick={() => void load()}><RefreshCw size={14} /> {en ? 'Refresh console' : 'Actualiser la console'}</button>
          </div>
        </>
      )}
      <button className="btn ghost sm btn-auto mt-8" onClick={onClose}><UserX size={14} /> {en ? 'Close' : 'Fermer'}</button>
    </section>
  );
}