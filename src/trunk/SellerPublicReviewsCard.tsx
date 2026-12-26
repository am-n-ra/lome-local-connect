import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { v25Api, type SellerReviewsSummary } from './v25-api';

export function SellerPublicReviewsCard({ facilityId }: { facilityId: string | null | undefined }) {
  const [data, setData] = useState<SellerReviewsSummary | null>(null);

  useEffect(() => {
    if (!facilityId) {
      setData(null);
      return;
    }
    let cancelled = false;
    void v25Api.getFacilityReviews(facilityId).then((res) => {
      if (!cancelled && res.ok && res.data && res.data.count > 0) {
        setData(res.data);
      } else if (!cancelled) {
        setData(null);
      }
    });
    return () => { cancelled = true; };
  }, [facilityId]);

  if (!data || data.count === 0) return null;

  return (
    <div className="cardbox mt-8" data-testid="seller-public-reviews">
      <div className="inline-row-between">
        <div className="eyebrow">Avis vérifiés</div>
        <span className="status ok tabular">
          <Star size={11} fill="currentColor" /> {data.averageRating} / 5 ({data.count})
        </span>
      </div>
      <div className="v25-review-list mt-6">
        {data.reviews.slice(0, 4).map((rev) => (
          <div className="v25-review-item" key={rev.id}>
            <div className="inline-row-between">
              <span className="v25-stars-inline" aria-label={`${rev.rating} sur 5`}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star key={n} size={11} fill={n <= rev.rating ? 'currentColor' : 'none'} />
                ))}
              </span>
              <span className="tiny muted">{new Date(rev.publishedAt).toLocaleDateString('fr-FR')}</span>
            </div>
            {rev.comment && <p className="tiny mt-4">{rev.comment}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
