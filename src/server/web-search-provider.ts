import { GoogleGenAI } from '@google/genai';

export interface DiscoveredWebEntity {
  canonicalDomain: string;
  name: string;
  verifiedUrl: string;
  summary: string;
  category: string;
  sourceProvider: 'gemini_grounding' | 'wikidata' | 'duckduckgo' | 'cache';
  status: 'unclaimed' | 'claim_pending' | 'claimed';
}

export interface WebDiscoveryResult {
  entities: DiscoveredWebEntity[];
  providerUsed: 'gemini_grounding' | 'open_web' | 'cache' | 'none';
  degraded: boolean;
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|0\.0\.0\.0|\[::1\]|::1|169\.254\.)/i;

export function sanitizeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || PRIVATE_HOST_RE.test(parsed.hostname)) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractCanonicalDomain(rawUrl: string): string | null {
  const safe = sanitizeExternalUrl(rawUrl);
  if (!safe) return null;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function dedupeByDomain(items: DiscoveredWebEntity[]): DiscoveredWebEntity[] {
  const seen = new Set<string>();
  const out: DiscoveredWebEntity[] = [];
  for (const item of items) {
    if (!item.canonicalDomain || seen.has(item.canonicalDomain)) continue;
    seen.add(item.canonicalDomain);
    out.push(item);
  }
  return out;
}

async function discoverViaGeminiGrounding(query: string): Promise<DiscoveredWebEntity[]> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return [];

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 8_000,
    },
  });

  const prompt = [
    `Trouve jusqu'à 4 sites web ou entreprises officielles correspondant à : "${query.slice(0, 120)}".`,
    'Retourne uniquement un JSON strict tableau d’objets : [{"name":"...","url":"https://...","summary":"1 phrase courte","category":"Tech|Service|Commerce|Média|Autre"}].',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    tools: [{ type: 'google_search' }],
  });

  const outputs = (interaction as { outputs?: Array<{ type?: string; text?: string; annotations?: Array<{ type?: string; url?: string; title?: string }> }> }).outputs ?? [];
  const discovered: DiscoveredWebEntity[] = [];

  for (const out of outputs) {
    if (out.type !== 'text') continue;
    // Extract verified grounding URL citations first (authoritative)
    for (const ann of out.annotations ?? []) {
      if (ann.type === 'url_citation' && ann.url) {
        const verifiedUrl = sanitizeExternalUrl(ann.url);
        const domain = verifiedUrl ? extractCanonicalDomain(verifiedUrl) : null;
        if (!verifiedUrl || !domain) continue;
        discovered.push({
          canonicalDomain: domain,
          name: (ann.title ?? domain).trim().slice(0, 80),
          verifiedUrl,
          summary: `Ressource en ligne associée à « ${query.slice(0, 60)} ».`,
          category: 'En ligne',
          sourceProvider: 'gemini_grounding',
          status: 'unclaimed',
        });
      }
    }
    // Parse structured JSON summary items when URL is valid
    if (out.text) {
      const jsonMatch = /\[[\s\S]*\]/.exec(out.text);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]) as Array<{ name?: string; url?: string; summary?: string; category?: string }>;
          for (const entry of parsed) {
            if (!entry?.url || !entry?.name) continue;
            const verifiedUrl = sanitizeExternalUrl(entry.url);
            const domain = verifiedUrl ? extractCanonicalDomain(verifiedUrl) : null;
            if (!verifiedUrl || !domain) continue;
            discovered.push({
              canonicalDomain: domain,
              name: String(entry.name).trim().slice(0, 80),
              verifiedUrl,
              summary: String(entry.summary ?? '').trim().slice(0, 180) || `Site officiel ${domain}.`,
              category: String(entry.category ?? 'En ligne').trim().slice(0, 40),
              sourceProvider: 'gemini_grounding',
              status: 'unclaimed',
            });
          }
        } catch {
          /* ignore malformed model JSON */
        }
      }
    }
  }

  return dedupeByDomain(discovered).slice(0, 5);
}

async function fetchWikidataSearchIds(query: string, lang: 'fr' | 'en'): Promise<Array<{ id: string; label: string; description: string; url: string }>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_500);
  try {
    const endpoint = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=${lang}&uselang=${lang}&format=json&limit=5&origin=*`;
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'OmniLocalConnect/2.5' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string; url?: string }>;
    };
    const rows: Array<{ id: string; label: string; description: string; url: string }> = [];
    for (const row of data.search ?? []) {
      if (!row.id || !row.label) continue;
      const rawUrl = row.url
        ? row.url.startsWith('//')
          ? `https:${row.url}`
          : row.url
        : row.concepturi ?? '';
      rows.push({
        id: String(row.id),
        label: String(row.label).trim(),
        description: String(row.description ?? '').trim(),
        url: rawUrl,
      });
    }
    return rows;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function discoverViaWikidata(query: string): Promise<DiscoveredWebEntity[]> {
  let rows = await fetchWikidataSearchIds(query, 'fr');
  if (rows.length < 2) {
    const enRows = await fetchWikidataSearchIds(query, 'en');
    const seenIds = new Set(rows.map((r) => r.id));
    for (const r of enRows) {
      if (!seenIds.has(r.id)) {
        seenIds.add(r.id);
        rows.push(r);
      }
    }
  }
  if (rows.length === 0) return [];

  const idsParam = rows.slice(0, 6).map((r) => r.id).join('|');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  const officialSites: DiscoveredWebEntity[] = [];
  const fallbackRefs: DiscoveredWebEntity[] = [];

  try {
    const endpoint = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(idsParam)}&props=labels|descriptions|claims&languages=fr|en&format=json&origin=*`;
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'OmniLocalConnect/2.5' },
    });
    const entityMap = res.ok
      ? ((await res.json()) as {
          entities?: Record<
            string,
            {
              labels?: Record<string, { value?: string }>;
              descriptions?: Record<string, { value?: string }>;
              claims?: {
                P856?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
              };
            }
          >;
        }).entities ?? {}
      : {};

    for (const row of rows.slice(0, 6)) {
      const entity = entityMap[row.id];
      const label = (entity?.labels?.fr?.value || entity?.labels?.en?.value || row.label).trim().slice(0, 80);
      const description = (
        entity?.descriptions?.fr?.value ||
        entity?.descriptions?.en?.value ||
        row.description ||
        'Entité référencée en ligne (non revendiquée sur Omni).'
      )
        .trim()
        .slice(0, 180);

      const officialRaw = entity?.claims?.P856
        ?.map((c) => c?.mainsnak?.datavalue?.value)
        .find((v): v is string => typeof v === 'string' && v.trim().length > 0);

      if (officialRaw) {
        const safeOfficial = sanitizeExternalUrl(officialRaw);
        const domain = safeOfficial ? extractCanonicalDomain(safeOfficial) : null;
        if (safeOfficial && domain) {
          officialSites.push({
            canonicalDomain: domain,
            name: label,
            verifiedUrl: safeOfficial,
            summary: description,
            category: 'Site officiel',
            sourceProvider: 'wikidata',
            status: 'unclaimed',
          });
          continue;
        }
      }

      const safeRef = sanitizeExternalUrl(row.url);
      if (safeRef) {
        fallbackRefs.push({
          canonicalDomain: `wikidata.org/wiki/${row.id.toLowerCase()}`,
          name: label,
          verifiedUrl: safeRef,
          summary: description,
          category: 'Référence Web',
          sourceProvider: 'wikidata',
          status: 'unclaimed',
        });
      }
    }
  } catch {
    for (const row of rows.slice(0, 4)) {
      const safeRef = sanitizeExternalUrl(row.url);
      if (!safeRef) continue;
      fallbackRefs.push({
        canonicalDomain: `wikidata.org/wiki/${row.id.toLowerCase()}`,
        name: row.label.slice(0, 80),
        verifiedUrl: safeRef,
        summary: row.description.slice(0, 180) || 'Entité référencée en ligne (non revendiquée sur Omni).',
        category: 'Référence Web',
        sourceProvider: 'wikidata',
        status: 'unclaimed',
      });
    }
  } finally {
    clearTimeout(timer);
  }

  return dedupeByDomain([...officialSites, ...fallbackRefs]).slice(0, 5);
}

async function discoverViaDuckDuckGo(query: string): Promise<DiscoveredWebEntity[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_500);
  try {
    const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'OmniLocalConnect/2.5' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    };
    const out: DiscoveredWebEntity[] = [];
    const pushIfExternal = (rawUrl: string, rawName: string, rawSummary: string) => {
      const verifiedUrl = sanitizeExternalUrl(rawUrl);
      const domain = verifiedUrl ? extractCanonicalDomain(verifiedUrl) : null;
      if (!verifiedUrl || !domain) return;
      // Ignore noisy internal DuckDuckGo category/search redirect links
      if (domain === 'duckduckgo.com' || domain.endsWith('.duckduckgo.com')) return;
      out.push({
        canonicalDomain: domain,
        name: rawName.trim().slice(0, 80),
        verifiedUrl,
        summary: rawSummary.trim().slice(0, 180),
        category: 'Web',
        sourceProvider: 'duckduckgo',
        status: 'unclaimed',
      });
    };

    if (data.AbstractURL && data.Heading) {
      pushIfExternal(data.AbstractURL, data.Heading, data.AbstractText || `Fiche en ligne pour ${data.Heading}.`);
    }
    for (const topic of (data.RelatedTopics ?? []).slice(0, 6)) {
      if (!topic.FirstURL || !topic.Text) continue;
      pushIfExternal(topic.FirstURL, topic.Text.split(' - ')[0], topic.Text);
    }
    return dedupeByDomain(out).slice(0, 4);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Provider-agnostic external Web discovery adapter:
 * 1) Uses Gemini Grounding (`gemini-helium` + google_search) when GEMINI_API_KEY is available.
 * 2) Falls back seamlessly to 100% free, key-less open Web APIs:
 *    Wikidata (with official website P856 resolution in FR/EN) + DuckDuckGo (filtered external links).
 * 3) Returns empty list safely if offline (zero fake data).
 */
export async function discoverWebEntities(rawQuery: string): Promise<WebDiscoveryResult> {
  const query = rawQuery.trim();
  if (query.length < 2) {
    return { entities: [], providerUsed: 'none', degraded: false };
  }

  let geminiFailed = false;
  if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const geminiResults = await discoverViaGeminiGrounding(query);
      if (geminiResults.length > 0) {
        return { entities: geminiResults, providerUsed: 'gemini_grounding', degraded: false };
      }
    } catch (error) {
      geminiFailed = true;
      console.warn('[omni-web-discovery] Gemini grounding unavailable, falling back to open web providers:', error instanceof Error ? error.message : error);
    }
  }

  const [wiki, ddg] = await Promise.all([discoverViaWikidata(query), discoverViaDuckDuckGo(query)]);
  const official = wiki.filter((w) => w.category === 'Site officiel');
  const otherWiki = wiki.filter((w) => w.category !== 'Site officiel');
  const combined = dedupeByDomain([...official, ...ddg, ...otherWiki]).slice(0, 6);
  if (combined.length > 0) {
    return { entities: combined, providerUsed: 'open_web', degraded: geminiFailed };
  }

  return { entities: [], providerUsed: 'none', degraded: geminiFailed };
}
