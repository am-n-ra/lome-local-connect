import { useEffect, useState } from 'react';
import { Building2, ExternalLink, Globe } from 'lucide-react';
import { v25Api, type WebEntityItem } from './v25-api';

interface WebSearchResultsSectionProps {
  query: string;
  onClaimWebEntity?: (entity: WebEntityItem) => void;
}

/**
 * Secondary Universal Web Search results block.
 * Rendered directly below Omni local/verified entities so Omni supply stays prioritized
 * while real online websites remain immediately visible without scrolling past secondary cards.
 */
export function WebSearchResultsSection({ query, onClaimWebEntity }: WebSearchResultsSectionProps) {
  const [items, setItems] = useState<WebEntityItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setItems([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void v25Api.searchWebEntities(q).then((res) => {
        if (cancelled) return;
        setLoading(false);
        if (res.ok && res.data?.entities) {
          setItems(res.data.entities);
        } else {
          setItems([]);
        }
      });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  if (query.trim().length < 2 || (!loading && items.length === 0)) return null;

  return (
    <div className="v25-web-results mt-10" data-testid="universal-web-results">
      <div className="v25-web-head">
        <span className="eyebrow">Aussi sur le Web · non revendiquée sur Omni</span>
        <span className="status gray tabular">
          <Globe size={11} /> {loading ? '…' : items.length}
        </span>
      </div>
      {loading ? (
        <p className="tiny muted mt-4">Recherche de sites officiels en ligne…</p>
      ) : (
        <div className="v25-web-list mt-6">
          {items.map((item) => (
            <article className="v25-web-card" key={item.canonicalDomain}>
              <div className="inline-row-between">
                <b className="tiny">{item.name}</b>
                <span className={`status ${item.category === 'Site officiel' ? 'ok' : 'gray'}`}>
                  {item.category === 'Site officiel' ? 'Site officiel' : 'En ligne'}
                </span>
              </div>
              <p className="tiny muted mt-4">{item.summary}</p>
              <div className="v25-web-actions mt-6">
                <a
                  href={item.verifiedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn ghost sm btn-xs-auto"
                >
                  <ExternalLink size={12} /> {item.canonicalDomain}
                </a>
                {onClaimWebEntity && (
                  <button
                    type="button"
                    className="btn ghost sm btn-xs-auto"
                    onClick={() => onClaimWebEntity(item)}
                  >
                    <Building2 size={12} /> Revendiquer
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
