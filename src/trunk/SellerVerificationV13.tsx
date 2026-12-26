import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { getAuthToken } from '../auth';
import { getSellerCatalogue, getSellerVerification } from './api';
import { Skeleton } from './Skeleton';
import { sellerVerificationBadge, sellerVerificationStep, verificationBadgeLabel, verificationStepLabel } from './verification-status';
import { VERIFICATION_TIERS } from '../domain/omni-core-rules';
import { sanitizeExternalUrl } from '../domain/entity-media';
import { sanitizePlainText } from './i18n';
import { OmniLogo } from './OmniLogo';
import type { SellerCatalogueFacility, SellerVerification } from './types';

/**
 * MENU-01 « Vérification » (maquette `seller-verif`) — « État de votre vérification ».
 *
 * Le vendeur voit OÙ EN EST son badge : badge public actuel, étape vraie (visite
 * terrain programmée, revue équipe, preuves en cours), seuil de preuves selon la
 * nature de l'entité (particulier 1 · commerce 3, R-4c), zone/date de visite.
 *
 * LECTURE SEULE (D-OPS-5) : aucun contact acheteur, aucun message, aucune écriture
 * de badge (la décision badge vit dans les files existantes, D-OPS-3). Le vendeur
 * publie déjà (S-31) — la vérification est une couche gagnée, pas une barrière.
 */
type Props = { onClose: () => void; selectedFacilityId?: string | null };

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'empty' } | { status: 'ready'; data: SellerVerification };

export function SellerVerificationV13({ onClose, selectedFacilityId: initialFacilityId = null }: Props) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [facilities, setFacilities] = useState<SellerCatalogueFacility[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialFacilityId);
  const [docKind, setDocKind] = useState<'id_card' | 'business_proof' | 'address_proof'>('id_card');
  const [proofPhone, setProofPhone] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofError, setProofError] = useState('');
  const [proofNotice, setProofNotice] = useState('');

  const handlePrepareEvidence = useCallback(() => {
    setProofError('');
    setProofNotice('');
    const cleanPhone = sanitizePlainText(proofPhone, 40);
    const cleanNote = sanitizePlainText(proofNote, 240);
    if (!cleanPhone && !proofUrl.trim() && cleanNote.length < 5) {
      setProofError('Renseignez un téléphone de contact, un lien sécurisé https:// ou une note pour l’équipe.');
      return;
    }
    if (proofUrl.trim()) {
      const safe = sanitizeExternalUrl(proofUrl);
      if (!safe) {
        setProofError('Le lien du justificatif doit commencer par https:// et rester valide.');
        return;
      }
    }
    setProofNotice('Dossier prêt pour la revue équipe. Vos offres restent en brouillon tant que la vérification n’est pas validée par un administrateur ou opérateur.');
    setProofUrl('');
    setProofNote('');
  }, [proofNote, proofPhone, proofUrl]);

  const load = useCallback(async (targetFacilityId?: string | null) => {
    setState({ status: 'loading' });
    const token = await getAuthToken();
    if (!token) { setState({ status: 'empty' }); return; }
    const catalogue = await getSellerCatalogue({ token });
    if (!catalogue.ok || !catalogue.data) { setState({ status: 'error', message: 'Votre catalogue ne peut pas être chargé pour le moment.' }); return; }
    setFacilities(catalogue.data.facilities);
    const chosenId = targetFacilityId ?? activeId;
    const facility = (chosenId ? catalogue.data.facilities.find((f) => f.id === chosenId) : null) ?? catalogue.data.facilities[0];
    if (!facility) { setState({ status: 'empty' }); return; }
    setActiveId(facility.id);
    const result = await getSellerVerification({ token, facilityId: facility.id });
    if (!result.ok || !result.data) { setState({ status: 'error', message: result.error?.message ?? 'Votre état de vérification ne peut pas être chargé pour le moment.' }); return; }
    setState({ status: 'ready', data: result.data });
  }, [activeId]);

  useEffect(() => { void load(initialFacilityId); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFacilityId]);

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
          <p>Créez vos offres en brouillon dès maintenant. Elles deviennent visibles sur Omni après contrôle de votre identité ou de votre activité par notre équipe (admin / opérateur).</p>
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
        <p className="sub mt-8">Vous publiez déjà. Créez ou revendiquez un lieu pour suivre l’état de sa vérification.</p>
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
                <div className="eyebrow">Pièces &amp; vérification d’identité</div>
                <p className="tiny muted mt-4">
                  Pour passer en revue équipe et débloquer la visibilité publique, préparez votre téléphone et votre justificatif (pièce officielle ou preuve d’activité).
                </p>
                {proofError && <p className="sheet-alert mt-6" role="alert">{proofError}</p>}
                {proofNotice && <p className="sheet-notice mt-6" role="status">{proofNotice}</p>}
                <div className="form-stack mt-8">
                  <div className="seg-buttons-tight">
                    {([
                      ['id_card', 'Pièce ID'],
                      ['business_proof', 'Activité'],
                      ['address_proof', 'Adresse'],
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
                  <input
                    className="input input-full"
                    type="tel"
                    maxLength={40}
                    value={proofPhone}
                    onChange={(e) => setProofPhone(e.target.value)}
                    placeholder="Téléphone joignable (ex. +228 90 00 00 00)"
                  />
                  <input
                    className="input input-full"
                    type="url"
                    maxLength={320}
                    value={proofUrl}
                    onChange={(e) => setProofUrl(e.target.value)}
                    placeholder="Lien sécurisé vers la pièce (https://…)"
                  />
                  <textarea
                    className="input input-full"
                    rows={2}
                    maxLength={240}
                    value={proofNote}
                    onChange={(e) => setProofNote(e.target.value)}
                    placeholder="Précision utile pour l’équipe (horaire de contact, registre, branche…)"
                  />
                  <button className="btn sm" type="button" onClick={handlePrepareEvidence}>
                    Préparer mon dossier de vérification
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
