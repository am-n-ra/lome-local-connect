import { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, RefreshCw, ScanLine } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { cameraStatusLabel } from '../../lib/camera-scanner';
import { parseEntityIdFromQr } from '../../trunk/entity-qr';

interface Props {
  // S1b (S-21): the public QR now has two targets — a facility (historic) or an entity (in-store).
  target?: 'facility' | 'entity';
  onDetected: (id: string) => void;
  onClose: () => void;
}

const SCANNER_ID = 'omni-public-qr-reader';

export function extractEntityId(raw: string): string | null {
  return parseEntityIdFromQr(raw);
}

// Extract an Omni facility id from a scanned payload: raw uuid, ?facility=<id>, or a URL ending in /<id>.
export function extractFacilityId(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  const uuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (uuid.test(text)) return text;
  try {
    const url = new URL(text);
    const param = url.searchParams.get('facility');
    if (param && uuid.test(param)) return param;
    const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
    if (uuid.test(last)) return last;
  } catch {
    const match = text.match(/facility=([0-9a-fA-F-]{36})/);
    if (match && uuid.test(match[1])) return match[1];
  }
  return null;
}

// Maquette QR sheet: real camera scan of a facility public QR -> opens the facility card.
export function PublicQrScannerSheet({ target = 'facility', onDetected, onClose }: Props) {
  const [state, setState] = useState<'starting' | 'scanning' | 'error'>('starting');
  const [error, setError] = useState('');
  const [manual, setManual] = useState('');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const detectedRef = useRef(false);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;
  const decodeRef = useRef(target === 'entity' ? extractEntityId : extractFacilityId);
  decodeRef.current = target === 'entity' ? extractEntityId : extractFacilityId;

  useEffect(() => {
    if (state !== 'scanning') return;
    let cancelled = false;
    let rafId = 0;
    let stream: MediaStream | null = null;
    const teardown = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (!scanner) return;
      const safeClear = () => { try { scanner.clear(); } catch { /* already cleared */ } };
      try {
        const stopping = scanner.stop();
        if (stopping && typeof stopping.then === 'function') stopping.then(safeClear).catch(safeClear);
        else safeClear();
      } catch {
        safeClear();
      }
    };
    const stopOnHidden = () => {
      if (document.visibilityState === 'hidden') {
        cancelled = true;
        teardown();
        if (!detectedRef.current) setState('starting');
      }
    };
    document.addEventListener('visibilitychange', stopOnHidden);

    const startScanner = async () => {
      try {
        if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          if (!cancelled) {
            setState('error');
            setError('La caméra n’est pas disponible sur cet appareil ou ce navigateur. Saisissez le code ci-dessous.');
          }
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
          return;
        }
        const waitForNode = (attempt = 0): Promise<HTMLElement | null> =>
          new Promise((resolve) => {
            const found = document.getElementById(SCANNER_ID);
            if (found || cancelled || attempt > 20) {
              resolve(found);
              return;
            }
            rafId = requestAnimationFrame(() => {
              void waitForNode(attempt + 1).then(resolve);
            });
          });
        const node = await waitForNode();
        if (cancelled) {
          teardown();
          return;
        }
        if (!node) {
          teardown();
          setState('error');
          setError('Zone caméra indisponible. Réessayez ou saisissez le code ci-dessous.');
          return;
        }
        const scanner = new Html5Qrcode(SCANNER_ID, { verbose: false });
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: { ideal: 'environment' } },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            if (cancelled || detectedRef.current) return;
            const id = decodeRef.current(decoded);
            if (!id) return;
            detectedRef.current = true;
            onDetectedRef.current(id);
          },
          () => undefined,
        );
        if (cancelled) teardown();
      } catch (caught) {
        if (cancelled) return;
        teardown();
        setState('error');
        setError(caught instanceof Error ? caught.message : 'La caméra est indisponible. Autorisez l’accès ou vérifiez l’appareil.');
      }
    };

    rafId = requestAnimationFrame(() => {
      void startScanner();
    });

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', stopOnHidden);
      teardown();
    };
  }, [state]);

  return (
    <div className="qrscan-embedded">
      <div className="qrscan-stage">
        {state === 'starting' ? (
          <div className="qrscan-empty">
            <Camera size={26} aria-hidden="true" />
            <p>Prêt à scanner ?</p>
            <button className="btn sm" type="button" onClick={() => setState('scanning')}>
              <Camera size={14} /> Autoriser la caméra
            </button>
            <small>La caméra ne démarre pas toute seule. Vous pouvez aussi saisir l’identifiant ci-dessous.</small>
          </div>
        ) : state === 'error' ? (
          <div className="qrscan-empty">
            <CameraOff size={26} aria-hidden="true" />
            <small>{error}</small>
            <button className="btn ghost sm" type="button" onClick={() => { setState('starting'); setError(''); }}>
              <RefreshCw size={13} /> Réessayer
            </button>
          </div>
        ) : (
          <div className="qrscan-live">
            <div id={SCANNER_ID} className="qrscan-reader" />
            <span className="qrscan-status">
              <Camera size={12} aria-hidden="true" /> {cameraStatusLabel(state === 'scanning' ? 'active' : 'permission_pending')}
            </span>
          </div>
        )}
      </div>
      <div className="qrscan-manual mt-8">
        <input
          id="omni-public-qr-manual"
          type="text"
          value={manual}
          onChange={(event) => setManual(event.target.value)}
          placeholder={target === 'entity' ? 'Lien ou ID de l’entité' : 'ID du lieu'}
          aria-label={target === 'entity' ? 'Code QR de l’entreprise' : 'Code QR du lieu'}
        />
        <button
          className="btn sm"
          type="button"
          disabled={!decodeRef.current(manual)}
          onClick={() => { const id = decodeRef.current(manual); if (id) onDetected(id); }}
        >
          <ScanLine size={14} /> Ouvrir
        </button>
      </div>
      <p className="qrscan-foot">
        {target === 'entity'
          ? 'QR d’entreprise : ouvre directement la page publique de l’entité (identité, succursales et offres) ≠ QR de transaction.'
          : 'QR public : ouvre la fiche du lieu sur la carte ≠ QR de transaction.'}
      </p>
      <button type="button" className="sr-only" onClick={onClose}>Fermer</button>
    </div>
  );
}
