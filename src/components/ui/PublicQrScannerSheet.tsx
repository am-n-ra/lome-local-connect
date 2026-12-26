import { useEffect, useRef, useState } from 'react';
import { X, Camera, CameraOff, RefreshCw, ScanLine } from 'lucide-react';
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
    <section className="omni-sheet omni-sheet-enter context-sheet" role="dialog" aria-modal="false" aria-label="Scanner un QR" style={{ height: '52%' }}>
      <div className="sheet-handle" />
      <div className="sheet-head">
        <div>
          <span className="section-kicker">Scanner un QR</span>
          <h2>Facilité publique</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Fermer"><X size={16} /></button>
      </div>
      <div className="maquette-cardbox" style={{ display: 'grid', placeItems: 'center', padding: 12 }}>
        {state === 'starting' ? (
          <div style={{ display: 'grid', placeItems: 'center', gap: 8, padding: 14, textAlign: 'center' }}>
            <Camera size={26} aria-hidden="true" />
            <p className="tiny muted" style={{ fontSize: 10 }}>Prêt à scanner ?</p>
            <button className="btn sm" type="button" onClick={() => setState('scanning')}><Camera size={14} /> Autoriser et démarrer la caméra</button>
            <span className="tiny muted" style={{ fontSize: 9 }}>La caméra ne démarre pas toute seule. Vous pouvez aussi saisir le code ci-dessous.</span>
          </div>
        ) : state === 'error' ? (
          <div style={{ display: 'grid', placeItems: 'center', gap: 8, padding: 14, textAlign: 'center' }}>
            <CameraOff size={26} aria-hidden="true" />
            <p className="tiny muted" style={{ fontSize: 10 }}>{error}</p>
            <button className="btn ghost sm" type="button" onClick={() => { setState('starting'); setError(''); }}><RefreshCw size={13} /> Réessayer</button>
          </div>
        ) : (
          <div style={{ width: '100%', maxWidth: 260 }}>
            <div id={SCANNER_ID} style={{ width: '100%', borderRadius: 14, overflow: 'hidden' }} />
            <span className="tiny muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, marginTop: 6 }}>
              <Camera size={12} aria-hidden="true" /> {cameraStatusLabel(state === 'scanning' ? 'active' : 'permission_pending')}
            </span>
          </div>
        )}
      </div>
      <div className="maquette-cardbox" style={{ marginTop: 8 }}>
        <label className="tiny muted" htmlFor="omni-public-qr-manual" style={{ display: 'block', marginBottom: 4 }}>Saisir le code</label>
        <div className="row" style={{ gap: 6 }}>
          <input id="omni-public-qr-manual" value={manual} onChange={(event) => setManual(event.target.value)} placeholder={target === 'entity' ? "ID de l'entité" : 'ID de la facilité'} aria-label={target === 'entity' ? "Code QR entité" : 'Code QR facilité'} style={{ flex: 1, minWidth: 0 }} />
          <button className="btn sm" type="button" disabled={!decodeRef.current(manual)} onClick={() => { const id = decodeRef.current(manual); if (id) onDetected(id); }}>
            <ScanLine size={14} /> Ouvrir
          </button>
        </div>
      </div>
      <p className="sub" style={{ textAlign: 'center', marginTop: 8, fontSize: 10, color: 'var(--ink-soft)' }}>
        {target === 'entity' ? 'QR public d’une entité : affiché en boutique, il applique la remise Omni.' : 'QR public : découvrir les offres.'} ≠ QR transaction.

      </p>
    </section>
  );
}
