import { useCallback, useState } from 'react';
import { Download, Share2 } from 'lucide-react';
import QRCode from 'qrcode';
import { ENTITY_ARCHETYPE_LABEL, formatOpeningHoursSummary, type EntityArchetype, type OpeningHoursConfig } from '../domain/entity-media';

type EntityPromoCardProps = {
  entityName: string;
  archetype?: EntityArchetype | null;
  category?: string | null;
  bio?: string | null;
  trustLabel: string;
  branchCount: number;
  offerCount: number;
  openingHours?: OpeningHoursConfig | null;
  qrPayload: string;
  bestDiscountLabel?: string | null;
};

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
      if (lines.length >= maxLines - 1) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

/**
 * Generates a crisp, shareable portrait PNG promo card (1080x1350) client-side
 * with the official Omni logo, entity identity, hours, branch count, and real
 * scannable QR code. Zero server cost, zero third-party dependency.
 */
export function EntityPromoCard({
  entityName,
  archetype,
  category,
  bio,
  trustLabel,
  branchCount,
  offerCount,
  openingHours,
  qrPayload,
  bestDiscountLabel,
}: EntityPromoCardProps) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const renderCardBlob = useCallback(async (): Promise<{ dataUrl: string; blob: Blob | null }> => {
    const W = 1080;
    const H = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible.');

    // Crisp monochrome background with subtle festive accent frame
    ctx.fillStyle = '#0f0f0f';
    ctx.fillRect(0, 0, W, H);

    // Outer white card surface
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(48, 48, W - 96, H - 96, 40);
    ctx.fill();

    // Accent top bar
    ctx.fillStyle = '#2e8b6f';
    ctx.beginPath();
    ctx.roundRect(48, 48, W - 96, 18, [40, 40, 0, 0]);
    ctx.fill();

    // Load official Omni logo safely
    try {
      const logoImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('logo load failed'));
        img.src = '/omni-logo-compact.png';
      });
      ctx.drawImage(logoImg, 96, 108, 72, 72);
    } catch {
      // Fallback monogram circle if logo asset is unreachable
      ctx.fillStyle = '#0f0f0f';
      ctx.beginPath();
      ctx.arc(132, 144, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 34px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('O', 132, 156);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 32px system-ui, sans-serif';
    ctx.fillText('OMNI', 186, 144);
    ctx.fillStyle = '#666666';
    ctx.font = '500 22px system-ui, sans-serif';
    ctx.fillText('Votre regard sur les offres disponibles', 186, 174);

    // Trust pill
    ctx.fillStyle = '#eef6f3';
    ctx.beginPath();
    ctx.roundRect(96, 224, 320, 46, 23);
    ctx.fill();
    ctx.fillStyle = '#1f6a54';
    ctx.font = '700 22px system-ui, sans-serif';
    ctx.fillText(trustLabel, 122, 255);

    // Archetype & Category eyebrow
    const eyebrowParts = [
      archetype ? ENTITY_ARCHETYPE_LABEL[archetype] : null,
      category ?? null,
    ].filter(Boolean);
    if (eyebrowParts.length > 0) {
      ctx.fillStyle = '#666666';
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.fillText(eyebrowParts.join(' · ').toUpperCase(), 96, 328);
    }

    // Entity name
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '800 62px system-ui, sans-serif';
    const nameLines = wrapLines(ctx, entityName, W - 192, 2);
    let y = 404;
    for (const line of nameLines) {
      ctx.fillText(line, 96, y);
      y += 72;
    }

    // Bio
    if (bio && bio.trim()) {
      ctx.fillStyle = '#444444';
      ctx.font = '400 28px system-ui, sans-serif';
      const bioLines = wrapLines(ctx, bio.trim(), W - 192, 3);
      y += 14;
      for (const line of bioLines) {
        ctx.fillText(line, 96, y);
        y += 40;
      }
    }

    // Discount highlight banner if available
    if (bestDiscountLabel) {
      y = Math.max(y + 24, 590);
      ctx.fillStyle = '#0f0f0f';
      ctx.beginPath();
      ctx.roundRect(96, y, W - 192, 86, 22);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 32px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(bestDiscountLabel, W / 2, y + 54);
      ctx.textAlign = 'left';
    }

    // Key facts row
    const factsY = 740;
    ctx.fillStyle = '#f6f6f4';
    ctx.beginPath();
    ctx.roundRect(96, factsY, W - 192, 132, 24);
    ctx.fill();
    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 26px system-ui, sans-serif';
    ctx.fillText(`${offerCount} offre${offerCount > 1 ? 's' : ''} · ${branchCount} lieu${branchCount > 1 ? 'x' : ''}`, 132, factsY + 52);
    ctx.fillStyle = '#555555';
    ctx.font = '500 24px system-ui, sans-serif';
    ctx.fillText(formatOpeningHoursSummary(openingHours), 132, factsY + 96);

    // Real scannable QR code
    const qrSize = 270;
    const qrCanvas = document.createElement('canvas');
    await QRCode.toCanvas(qrCanvas, qrPayload, { width: qrSize, margin: 1, color: { dark: '#0f0f0f', light: '#ffffff' } });
    const qrX = (W - qrSize) / 2;
    const qrY = 918;
    ctx.strokeStyle = '#e8e8e6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(qrX - 18, qrY - 18, qrSize + 36, qrSize + 36, 28);
    ctx.stroke();
    ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

    ctx.fillStyle = '#0f0f0f';
    ctx.font = '700 24px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Scannez pour voir nos offres sur Omni', W / 2, qrY + qrSize + 62);
    ctx.textAlign = 'left';

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return { dataUrl, blob };
  }, [entityName, archetype, category, bio, trustLabel, branchCount, offerCount, openingHours, qrPayload, bestDiscountLabel]);

  const handleDownload = useCallback(async () => {
    setBusy(true);
    setNotice('');
    try {
      const { dataUrl } = await renderCardBlob();
      setPreviewUrl(dataUrl);
      const a = document.createElement('a');
      const slug = entityName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'entite';
      a.href = dataUrl;
      a.download = `omni-promo-${slug}.png`;
      a.click();
      setNotice('Visuel promo PNG téléchargé.');
    } catch {
      setNotice('Impossible de générer le visuel pour le moment.');
    } finally {
      setBusy(false);
    }
  }, [renderCardBlob, entityName]);

  const handleShare = useCallback(async () => {
    setBusy(true);
    setNotice('');
    try {
      const { dataUrl, blob } = await renderCardBlob();
      setPreviewUrl(dataUrl);
      if (blob && typeof navigator !== 'undefined' && navigator.share) {
        const file = new File([blob], 'omni-promo.png', { type: 'image/png' });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ title: entityName, text: `Découvrez ${entityName} sur Omni`, files: [file] });
          setNotice('Visuel partagé.');
          return;
        }
      }
      await navigator.clipboard?.writeText(qrPayload).catch(() => {});
      setNotice('Lien copié (vous pouvez aussi télécharger le PNG).');
    } catch {
      setNotice('Partage annulé.');
    } finally {
      setBusy(false);
    }
  }, [renderCardBlob, entityName, qrPayload]);

  return (
    <div className="entity-promo-box mt-8">
      <div className="inline-row-between">
        <div>
          <b className="tiny block">Visuel promo prêt à partager</b>
          <span className="tiny muted">Image PNG HD avec votre logo, horaires, badge et QR public pour WhatsApp et réseaux.</span>
        </div>
      </div>
      {previewUrl && (
        <div className="entity-promo-preview mt-8">
          <img src={previewUrl} alt={`Visuel promotionnel de ${entityName}`} />
        </div>
      )}
      <div className="btnrow mt-8">
        <button className="btn sm" type="button" disabled={busy} onClick={() => void handleDownload()}>
          <Download size={13} /> {busy ? 'Génération…' : 'Télécharger le PNG'}
        </button>
        <button className="btn ghost sm" type="button" disabled={busy} onClick={() => void handleShare()}>
          <Share2 size={13} /> Partager
        </button>
      </div>
      {notice && <p className="tiny muted mt-6" role="status">{notice}</p>}
    </div>
  );
}
