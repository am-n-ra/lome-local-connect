import { ArrowUpRight } from 'lucide-react';
import { sanitizeAdCreative, type AdCreative } from '../domain/ads';

interface AdSlotCardProps {
  creative: AdCreative | null | undefined;
  onOpenFacility?: (facilityId: string) => void;
  compact?: boolean;
}

/**
 * Non-intrusive, clearly labeled native sponsored placement.
 * Renders nothing if no safe creative is active (zero broken boxes or layout shift).
 */
export function AdSlotCard({ creative, onOpenFacility, compact = false }: AdSlotCardProps) {
  const safe = sanitizeAdCreative(creative);
  if (!safe) return null;

  const content = (
    <>
      <div className="ad-slot-meta">
        <span className="ad-slot-badge">{safe.badgeLabel ?? 'Sponsorisé'}</span>
        <span className="ad-slot-sponsor">{safe.sponsorName}</span>
      </div>
      <div className="ad-slot-body">
        {safe.imageUrl && (
          <img
            src={safe.imageUrl}
            alt=""
            className="ad-slot-thumb"
            loading="lazy"
            decoding="async"
          />
        )}
        <div className="ad-slot-copy">
          <b>{safe.headline}</b>
          {safe.subtitle && <small>{safe.subtitle}</small>}
        </div>
        <span className="ad-slot-cta" aria-hidden="true">
          <ArrowUpRight size={15} />
        </span>
      </div>
    </>
  );

  if (safe.facilityId && onOpenFacility) {
    return (
      <button
        type="button"
        className={`ad-slot-card${compact ? ' compact' : ''}`}
        onClick={() => onOpenFacility(safe.facilityId!)}
        aria-label={`Sponsorisé : ${safe.sponsorName} · ${safe.headline}`}
      >
        {content}
      </button>
    );
  }

  if (safe.targetUrl) {
    return (
      <a
        href={safe.targetUrl}
        target="_blank"
        rel="noopener noreferrer sponsored"
        className={`ad-slot-card${compact ? ' compact' : ''}`}
        aria-label={`Sponsorisé : ${safe.sponsorName} · ${safe.headline}`}
      >
        {content}
      </a>
    );
  }

  return (
    <div className={`ad-slot-card${compact ? ' compact' : ''}`} role="complementary" aria-label="Annonce sponsorisée">
      {content}
    </div>
  );
}
