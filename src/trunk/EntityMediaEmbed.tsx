import { useState } from 'react';
import { ExternalLink, Play } from 'lucide-react';
import { parseVideoEmbed, sanitizeExternalUrl, videoProviderLabel, type EntityMediaItem } from '../domain/entity-media';

type EntityMediaEmbedProps = {
  items: EntityMediaItem[];
  title?: string;
};

/**
 * Renders an entity's public media gallery safely:
 * - Images are filtered strictly to https: URLs.
 * - Video embeds are click-to-load sandboxed iframes from allowlisted providers only
 *   (YouTube no-cookie, Vimeo, TikTok, Instagram). Zero raw HTML injection.
 */
export function EntityMediaEmbed({ items, title = 'Galerie & médias' }: EntityMediaEmbedProps) {
  const [activeEmbeds, setActiveEmbeds] = useState<Record<number, boolean>>({});
  if (!items || items.length === 0) return null;

  return (
    <div className="entity-media-section">
      <div className="menu-section-label">{title}</div>
      <div className="entity-media-grid">
        {items.map((item, idx) => {
          if (item.kind === 'image') {
            const safeUrl = sanitizeExternalUrl(item.url);
            if (!safeUrl) return null;
            return (
              <figure className="entity-media-card" key={`${safeUrl}-${idx}`}>
                <img src={safeUrl} alt={item.alt ?? item.caption ?? 'Visuel de l’entité'} loading="lazy" />
                {item.caption && <figcaption className="tiny muted">{item.caption}</figcaption>}
              </figure>
            );
          }
          const parsed = parseVideoEmbed(item.url);
          if (!parsed) return null;
          const providerLabel = videoProviderLabel(parsed.provider);
          const isLoaded = activeEmbeds[idx] === true;
          return (
            <div className="entity-media-card entity-embed-card" key={`${parsed.embedUrl}-${idx}`}>
              {isLoaded ? (
                <iframe
                  src={parsed.embedUrl}
                  title={item.caption ?? `Vidéo ${providerLabel}`}
                  className="entity-embed-frame"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                  allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              ) : (
                <button
                  type="button"
                  className="entity-embed-placeholder"
                  onClick={() => setActiveEmbeds((cur) => ({ ...cur, [idx]: true }))}
                  aria-label={`Lire la vidéo ${providerLabel}${item.caption ? ` : ${item.caption}` : ''}`}
                >
                  <span className="entity-embed-play" aria-hidden="true"><Play size={18} /></span>
                  <b>Vidéo {providerLabel}</b>
                  {item.caption && <span className="tiny muted">{item.caption}</span>}
                  <span className="tiny muted">Touchez pour charger</span>
                </button>
              )}
              <a
                className="entity-embed-link tiny"
                href={parsed.canonicalUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={12} /> Ouvrir sur {providerLabel}
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}
