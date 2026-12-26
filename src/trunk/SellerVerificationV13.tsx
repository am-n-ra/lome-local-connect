import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Camera, CheckCircle2, ExternalLink, FileText, ShieldCheck, Upload } from 'lucide-react';
import { getAuthToken } from '../auth';
import {
  createSellerKycDraft,
  getKycEnvironmentStatus,
  getSellerCatalogue,
  getSellerVerification,
  startExternalKycSession,
  submitSellerKycEvidence,
  uploadFacilityEvidence,
} from './api';
import { Skeleton } from './Skeleton';
import { sellerVerificationBadge, sellerVerificationStep, verificationBadgeLabel, verificationStepLabel } from './verification-status';
import { VERIFICATION_TIERS } from '../domain/omni-core-rules';
import { sanitizePlainText } from './i18n';
import { OmniLogo } from './OmniLogo';
import { KycDoubleCaptureCard } from './KycDoubleCaptureCard';
import type { ClaimDraftResult, ClaimEvidenceItem, EvidenceKind, SellerCatalogueFacility, SellerVerification } from './types';

/**
 * MENU-01 « Vérification » — état du badge et dossier visuel vendeur.
 * Brouillons libres pour créer ses offres ; la visibilité publique suit la
 * vérification réelle des pièces (photo ID, activité, façade) par l'équipe ou
 * via le parcours de contrôle express.
 */
type Props = { onClose: () => void; selectedFacilityId?: string | null };

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'empty' } | { status: 'ready'; data: SellerVerification };

type UploadedKycItem = ClaimEvidenceItem & { fileName: string; kindLabel: string };

const KYC_KIND_LABELS: Record<EvidenceKind, string> = {
  identity: 'Pièce d’identité',
  company: 'Preuve d’activité',
  facility: 'Façade du lieu',
  location: 'Justificatif adresse',
  product: 'Visuel produit',
  service: 'Preuve service',
};

export function SellerVerificationV13({ onClose, selectedFacilityId: initialFacilityId = null }: Props) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [facilities, setFacilities] = useState<SellerCatalogueFacility[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialFacilityId);
  const [docKind, setDocKind] = useState<'identity' | 'company' | 'location'>('identity');
  const [proofPhone, setProofPhone] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofError, setProofError] = useState('');
  const [proofNotice, setProofNotice] = useState('');

  const [kycDraft, setKycDraft] = useState<ClaimDraftResult | null>(null);
  const [uploadedItems, setUploadedItems] = useState<UploadedKycItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [externalBusy, setExternalBusy] = useState(false);
  const [kycEnv, setKycEnv] = useState<{ externalConfigured: boolean; providerLabel: string | null; storageAvailable: boolean }>({
    externalConfigured: false,
    providerLabel: null,
    storageAvailable: true,
  });

  const load = useCallback(async (targetFacilityId?: string | null) => {
    setState({ status: 'loading' });
    const token = await getAuthToken();
    if (!token) { setState({ status: 'empty' }); return; }
    const [catalogue, envRes] = await Promise.all([
      getSellerCatalogue({ token }),
      getKycEnvironmentStatus({ token }).catch(() => null),
    ]);
    if (envRes?.ok && envRes.data) {
      setKycEnv({
        externalConfigured: envRes.data.externalKyc.configured,
        providerLabel: envRes.data.externalKyc.providerLabel,
        storageAvailable: envRes.data.privateStorageAvailable,
      });
    }
    if (!catalogue.ok || !catalogue.data) { setState({ status: 'error', message: 'Votre catalogue ne peut pas être chargé pour le moment.' }); return; }
    setFacilities(catalogue.data.facilities);
    const chosenId = targetFacilityId ?? activeId;
    const facility = (chosenId ? catalogue.data.facilities.find((f) => f.id === chosenId) : null) ?? catalogue.data.facilities[0];
    if (!facility) { setState({ status: 'empty' }); return; }
    if (facility.id !== activeId) {
      setKycDraft(null);
      setUploadedItems([]);
    }
    setActiveId(facility.id);
    const result = await getSellerVerification({ token, facilityId: facility.id });
    if (!result.ok || !result.data) { setState({ status: 'error', message: result.error?.message ?? 'Votre état de vérification ne peut pas être chargé pour le moment.' }); return; }
    setState({ status: 'ready', data: result.data });
  }, [activeId]);

  useEffect(() => {
    void load(initialFacilityId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFacilityId]);

  const ensureDraft = useCallback(async (token: string, facilityId: string): Promise<ClaimDraftResult | null> => {
    if (kycDraft && kycDraft.facilityId === facilityId && (kycDraft.state === 'draft' || kycDraft.state === 'needs_more_evidence')) {
      return kycDraft;
    }
    const res = await createSellerKycDraft({ token, facilityId });
    if (!res.ok || !res.data) {
      setProofError(res.error?.message ?? 'Impossible d’ouvrir le dossier de vérification.');
      return null;
    }
    setKycDraft(res.data);
    return res.data;
  }, [kycDraft]);

  const handleFilePicked = useCallback(async (file: File | null) => {
    if (!file || !activeId) return;
    setProofError('');
    setProofNotice('');
    if (!kycEnv.storageAvailable) {
      setProofError('Le dépôt de pièces privées est indisponible dans cet environnement.');
      return;
    }
    setUploading(true);
    setUploadProgress(5);
    try {
      const token = await getAuthToken();
      if (!token) { setProofError('Reconnectez-vous pour ajouter une pièce.'); return; }
      const draft = await ensureDraft(token, activeId);
      if (!draft) return;
      if (draft.state !== 'draft' && draft.state !== 'needs_more_evidence') {
        setProofError('Un dossier est déjà en cours de revue par l’équipe.');
        return;
      }
      const item = await uploadFacilityEvidence({
        requestId: draft.requestId,
        evidenceKind: docKind,
        file,
        token,
        onProgress: (pct) => setUploadProgress(Math.max(10, Math.round(pct))),
      });
      setUploadedItems((prev) => [
        ...prev,
        {
          ...item,
          fileName: file.name,
          kindLabel: KYC_KIND_LABELS[docKind],
        },
      ]);
      setProofNotice(`${KYC_KIND_LABELS[docKind]} ajouté de façon confidentielle.`);
    } catch (err) {
      setProofError(err instanceof Error ? err.message : 'L’envoi du visuel a échoué. Réessayez avec une image JPEG/PNG/WebP ou un PDF.');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }, [activeId, docKind, ensureDraft, kycEnv.storageAvailable]);

  const handleSubmitDossier = useCallback(async () => {
    if (!activeId) return;
    setProofError('');
    setProofNotice('');
    if (uploadedItems.length === 0) {
      setProofError('Ajoutez au moins une photo de pièce d’identité ou un justificatif avant d’envoyer.');
      return;
    }
    const cleanPhone = sanitizePlainText(proofPhone, 40) || null;
    const cleanNote = sanitizePlainText(proofNote, 240) || null;
    setSubmitting(true);
    try {
      const token = await getAuthToken();
      if (!token) { setProofError('Reconnectez-vous pour soumettre votre dossier.'); return; }
      const draft = await ensureDraft(token, activeId);
      if (!draft) return;
      const res = await submitSellerKycEvidence({
        token,
        requestId: draft.requestId,
        version: draft.version,
        evidence: uploadedItems.map(({ evidenceKind, objectKey, checksum }) => ({ evidenceKind, objectKey, checksum })),
        declaredPhone: cleanPhone,
        note: cleanNote,
      });
      if (!res.ok || !res.data) {
        setProofError(res.error?.message ?? 'L’envoi du dossier a échoué.');
        return;
      }
      setUploadedItems([]);
      setProofNote('');
      setProofNotice('Dossier visuel transmis à l’équipe. Votre fiche devient visible publiquement dès validation.');
      await load(activeId);
    } catch {
      setProofError('Impossible de transmettre le dossier pour le moment.');
    } finally {
      setSubmitting(false);
    }
  }, [activeId, ensureDraft, load, proofNote, proofPhone, uploadedItems]);

  const handleStartExternalKyc = useCallback(async () => {
    if (!activeId) return;
    setProofError('');
    setProofNotice('');
    setExternalBusy(true);
    try {
      const token = await getAuthToken();
      if (!token) { setProofError('Reconnectez-vous pour lancer la vérification express.'); return; }
      const res = await startExternalKycSession({ token, facilityId: activeId });
      if (!res.ok || !res.data) {
        setProofError(res.error?.message ?? 'Vérification express indisponible pour le moment.');
        return;
      }
      window.open(res.data.verificationUrl, '_blank', 'noopener,noreferrer');
      setProofNotice('Parcours de vérification d’identité ouvert dans un nouvel onglet. Revenez ici une fois terminé.');
    } catch {
      setProofError('Impossible d’ouvrir la vérification express.');
    } finally {
      setExternalBusy(false);
    }
  }, [activeId]);

  return (
    <section className="sheet h-mid" data-sheet="verification" role="region" aria-label="Vérification de l’entité">
      <div className="handle" />
      <div className="sheet-head">
        <div className="menu-head-brand">
          <OmniLogo size={26} />
          <div><div className="eyebrow">Paliers de confiance</div><h1>État de votre vérification</h1></div>
        </div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>
      <div className="editorial-banner mt-8">
        <div>
          <span className="gold-pill-badge">Échelle 0 à 4</span>
          <h3>Brouillons libres, visibilité après vérification</h3>
          <p>Préparez vos offres en brouillon librement. Elles deviennent publiques dès que l’équipe valide votre pièce d’identité ou votre activité.</p>
        </div>
      </div>

      {facilities.length > 1 && (
        <div className="chips mt-8" role="group" aria-label="Choisir une branche à vérifier">
          {facilities.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip${activeId === f.id ? ' active' : ''}`}
              aria-pressed={activeId === f.id}
              onClick={() => void load(f.id)}
            >
              <span className="dot" />{f.name}
            </button>
          ))}
        </div>
      )}

      {state.status === 'loading' && <Skeleton variant="kv" count={4} />}

      {state.status === 'error' && (
        <div role="alert" className="sheet-alert">
          <p className="sub">{state.message}</p>
          <button className="btn ghost sm btn-auto mt-6" type="button" onClick={() => void load()}>Réessayer</button>
        </div>
      )}

      {state.status === 'empty' && (
        <p className="sub mt-8">Créez ou revendiquez une entité pour suivre l’état de sa vérification.</p>
      )}

      {state.status === 'ready' && (() => {
        const data = state.data;
        const badge = sellerVerificationBadge(data.trustState);
        const step = sellerVerificationStep({ trustState: data.trustState, requestState: data.requestState, visitState: data.visitState });
        const hasVisit = data.visitState === 'a_visiter' || data.visitState === 'en_cours';
        const stepLabel = verificationStepLabel(step, { qualifyingSales: data.qualifyingSales, requiredCount: data.requiredCount }, hasVisit);
        const stepTone = step === 'badge_settled' ? 'ok' : step === 'not_requested' ? 'gray' : 'warn';
        const currentTier = badge === 'confirmed'
          ? (data.qualifyingSales >= data.requiredCount ? 4 : 3)
          : badge === 'unconfirmed'
            ? (data.requestState ? 2 : 1)
            : 0;
        const inReviewAlready = data.requestState === 'submitted' || data.requestState === 'admin_review';
        return (
          <>
            <div className="cardbox mt-10">
              <div className="kv"><span>Entité</span><b>{data.facilityName}</b></div>
              <div className="kv"><span>Badge actuel</span><b className={`status ${badge === 'confirmed' ? 'ok' : badge === 'unconfirmed' ? 'warn' : 'dash'}`}>{verificationBadgeLabel(badge)}</b></div>
              <div className="kv"><span>Étape</span><b className={`status ${stepTone}`}>{stepLabel}</b></div>
              {hasVisit && (
                <div className="kv"><span>Visite terrain</span><b>{data.visitZone ? `Zone ${data.visitZone}` : 'Zone à préciser'}{data.visitDate ? ` · ${new Date(data.visitDate).toLocaleDateString('fr-FR')}` : ''}</b></div>
              )}
              <div className="kv"><span>Preuves exigées</span><b className="tabular">{data.requiredCount > 1 ? `${data.requiredCount} ventes (commerce)` : '1 vente (particulier)'}</b></div>
              <div className="kv"><span>Ventes qualifiantes</span><b className="tabular">{data.requiredCount > 1 ? `${data.qualifyingSales}/${data.requiredCount}` : data.qualifyingSales > 0 ? 'Acquise' : 'En attente'}</b></div>
            </div>
            <div className="tier-ladder" role="list" aria-label="Paliers de vérification Omni">
              {Object.values(VERIFICATION_TIERS).map((tier) => {
                const reached = tier.tier <= currentTier;
                const active = tier.tier === currentTier;
                return (
                  <div key={tier.tier} role="listitem" className={`tier-row${reached ? ' reached' : ''}${active ? ' active' : ''}`}>
                    <span className="tier-num tabular">{tier.tier}</span>
                    <div className="tier-copy">
                      <b>{tier.label}</b>
                      <small>{tier.description}</small>
                    </div>
                    {active && <span className="status ok">Actuel</span>}
                    {!active && reached && <ShieldCheck size={14} />}
                  </div>
                );
              })}
            </div>
            <p className="tiny muted mt-8">
              Chaque palier est gagné par des preuves réelles et reste réversible en cas de signalements confirmés.
            </p>
            {badge !== 'confirmed' && (
              <div className="cardbox mt-10">
                <div className="eyebrow">Justificatifs visuels &amp; identité</div>
                <p className="tiny muted mt-4">
                  Ajoutez la photo de votre pièce officielle (CNI, passeport) ou de votre point d’activité. Vos documents restent strictement privés.
                </p>
                {proofError && <p className="sheet-alert mt-6" role="alert">{proofError}</p>}
                {proofNotice && <p className="sheet-notice mt-6" role="status">{proofNotice}</p>}
                {inReviewAlready && uploadedItems.length === 0 && (
                  <p className="sheet-notice mt-6" role="status">
                    Dossier déjà envoyé à l’équipe de vérification. Vous recevrez une notification dès validation.
                  </p>
                )}

                {kycEnv.externalConfigured && (
                  <div className="kyc-express-box mt-8">
                    <div>
                      <b className="tiny block">Vérification d’identité express</b>
                      <span className="tiny muted">Contrôle automatique gratuit par caméra (pièce + selfie) en 60 s.</span>
                    </div>
                    <button
                      className="btn ghost sm btn-auto"
                      type="button"
                      disabled={externalBusy}
                      onClick={() => void handleStartExternalKyc()}
                    >
                      <ExternalLink size={13} /> {externalBusy ? 'Ouverture…' : 'Lancer express'}
                    </button>
                  </div>
                )}

                <KycDoubleCaptureCard />

                <div className="form-stack mt-8">
                  <div className="seg-buttons-tight" role="group" aria-label="Type de justificatif">
                    {([
                      ['identity', 'Pièce ID'],
                      ['company', 'Activité'],
                      ['location', 'Façade / Adresse'],
                    ] as const).map(([kind, label]) => (
                      <button
                        key={kind}
                        type="button"
                        className={docKind === kind ? 'btn sm' : 'btn ghost sm'}
                        onClick={() => setDocKind(kind)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="inline-row-gap">
                    <label className="btn ghost sm flex-1-fld">
                      <Camera size={14} /> {uploading ? `Envoi ${uploadProgress}%…` : 'Prendre une photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        capture="environment"
                        hidden
                        disabled={uploading || inReviewAlready || !kycEnv.storageAvailable}
                        onChange={(e) => { const f = e.currentTarget.files?.[0] ?? null; e.currentTarget.value = ''; void handleFilePicked(f); }}
                      />
                    </label>
                    <label className="btn ghost sm flex-1-fld">
                      <Upload size={14} /> {uploading ? '…' : 'Photo / PDF'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        hidden
                        disabled={uploading || inReviewAlready || !kycEnv.storageAvailable}
                        onChange={(e) => { const f = e.currentTarget.files?.[0] ?? null; e.currentTarget.value = ''; void handleFilePicked(f); }}
                      />
                    </label>
                  </div>

                  {!kycEnv.storageAvailable && (
                    <p className="tiny muted">Stockage privé de documents non activé ici : utilisez le contrôle express s’il est actif ou contactez l’équipe.</p>
                  )}

                  {uploadedItems.length > 0 && (
                    <div className="kyc-uploaded-list">
                      {uploadedItems.map((item, idx) => (
                        <div className="kv" key={`${item.objectKey}-${idx}`}>
                          <span className="tiny inline-row-gap">
                            <FileText size={13} />
                            <b>{item.kindLabel}</b> · {item.fileName}
                          </span>
                          <CheckCircle2 size={14} />
                        </div>
                      ))}
                    </div>
                  )}

                  <input
                    className="input input-full"
                    type="tel"
                    maxLength={40}
                    value={proofPhone}
                    onChange={(e) => setProofPhone(e.target.value)}
                    placeholder="Téléphone joignable (ex. +228 90 00 00 00)"
                  />
                  <textarea
                    className="input input-full"
                    rows={2}
                    maxLength={240}
                    value={proofNote}
                    onChange={(e) => setProofNote(e.target.value)}
                    placeholder="Précision utile pour l’équipe (horaire d’appel, registre, point exact…)"
                  />
                  <button
                    className="btn sm"
                    type="button"
                    disabled={submitting || uploading || uploadedItems.length === 0 || inReviewAlready}
                    onClick={() => void handleSubmitDossier()}
                  >
                    {submitting ? 'Transmission…' : `Envoyer à la revue équipe (${uploadedItems.length})`}
                  </button>
                </div>
              </div>
            )}
          </>
        );
      })()}
    </section>
  );
}
