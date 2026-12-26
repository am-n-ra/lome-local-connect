import { useState } from 'react';
import { Camera, CheckCircle2, ShieldCheck, Upload, UserCheck } from 'lucide-react';
import { v25Api } from './v25-api';

interface PreviewFile {
  name: string;
  previewUrl: string;
}

export function KycDoubleCaptureCard() {
  const [idFile, setIdFile] = useState<PreviewFile | null>(null);
  const [selfieFile, setSelfieFile] = useState<PreviewFile | null>(null);
  const [facadeFile, setFacadeFile] = useState<PreviewFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handlePick = (slot: 'id' | 'selfie' | 'facade', file: File | null) => {
    if (!file) return;
    const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
    const entry = { name: file.name, previewUrl: url };
    if (slot === 'id') setIdFile(entry);
    else if (slot === 'selfie') setSelfieFile(entry);
    else setFacadeFile(entry);
    setStatusMsg('');
    setErrorMsg('');
  };

  const canValidate = Boolean(idFile && selfieFile);

  const handleConfirmPair = async () => {
    if (!idFile || !selfieFile) {
      setErrorMsg('Ajoutez à la fois votre pièce d’identité et votre portrait/selfie.');
      return;
    }
    setSaving(true);
    setErrorMsg('');
    const res = await v25Api.recordKycPair({
      idDocumentRef: idFile.name,
      portraitSelfieRef: selfieFile.name,
      facadeProofRef: facadeFile?.name ?? null,
    });
    setSaving(false);
    if (res.ok) {
      setStatusMsg('Duo KYC enregistré (pièce + portrait). Prêt pour comparaison par l’équipe.');
    } else {
      setErrorMsg(res.error ?? 'Enregistrement impossible.');
    }
  };

  return (
    <div className="cardbox mt-10 v25-kyc-pair">
      <div className="inline-row-between">
        <div>
          <div className="eyebrow">Double contrôle obligatoire</div>
          <b>Pièce d’identité + portrait / selfie</b>
        </div>
        <UserCheck size={16} />
      </div>
      <p className="tiny muted mt-4">
        Pour protéger les acheteurs, l’équipe compare votre pièce d’identité et votre portrait côte à côte avant de valider votre activité.
      </p>

      <div className="v25-kyc-grid mt-8">
        <div className={`v25-kyc-slot${idFile ? ' done' : ''}`}>
          <div className="v25-kyc-slot-head">
            <b className="tiny">1. Pièce d’identité</b>
            {idFile && <CheckCircle2 size={13} />}
          </div>
          {idFile?.previewUrl ? (
            <img src={idFile.previewUrl} alt="Aperçu pièce d’identité" className="v25-kyc-thumb" />
          ) : (
            <div className="v25-kyc-placeholder tiny muted">Recto lisible, sans reflet</div>
          )}
          <div className="inline-row-gap mt-6">
            <label className="btn ghost sm flex-1-fld">
              <Camera size={13} /> Photo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                hidden
                onChange={(e) => { handlePick('id', e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
              />
            </label>
            <label className="btn ghost sm flex-1-fld">
              <Upload size={13} /> Fichier
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                hidden
                onChange={(e) => { handlePick('id', e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
              />
            </label>
          </div>
        </div>

        <div className={`v25-kyc-slot${selfieFile ? ' done' : ''}`}>
          <div className="v25-kyc-slot-head">
            <b className="tiny">2. Portrait / selfie</b>
            {selfieFile && <CheckCircle2 size={13} />}
          </div>
          {selfieFile?.previewUrl ? (
            <img src={selfieFile.previewUrl} alt="Aperçu portrait selfie" className="v25-kyc-thumb portrait" />
          ) : (
            <div className="v25-kyc-placeholder tiny muted">Visage centré, bonne lumière</div>
          )}
          <div className="inline-row-gap mt-6">
            <label className="btn ghost sm flex-1-fld">
              <Camera size={13} /> Selfie
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="user"
                hidden
                onChange={(e) => { handlePick('selfie', e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
              />
            </label>
            <label className="btn ghost sm flex-1-fld">
              <Upload size={13} /> Fichier
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                hidden
                onChange={(e) => { handlePick('selfie', e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
              />
            </label>
          </div>
        </div>
      </div>

      <div className="v25-kyc-optional mt-6">
        <span className="tiny muted">3. Façade / activité (optionnel) : {facadeFile ? facadeFile.name : 'non ajoutée'}</span>
        <label className="btn ghost sm btn-xs-auto">
          <Upload size={12} /> Ajouter
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            onChange={(e) => { handlePick('facade', e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }}
          />
        </label>
      </div>

      <button
        type="button"
        className="btn sm mt-8"
        disabled={!canValidate || saving}
        onClick={() => void handleConfirmPair()}
      >
        <ShieldCheck size={14} /> {saving ? 'Enregistrement…' : canValidate ? 'Valider le duo pièce + portrait' : 'Pièce et selfie requis'}
      </button>

      {statusMsg && <p className="sheet-notice mt-6" role="status">{statusMsg}</p>}
      {errorMsg && <p className="sheet-alert mt-6" role="alert">{errorMsg}</p>}
    </div>
  );
}
