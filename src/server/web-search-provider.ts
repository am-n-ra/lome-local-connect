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

async function discoverViaWikidata(query: string): Promise<DiscoveredWebEntity[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_500);
  try {
    const endpoint = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=fr&format=json&limit=4&origin=*`;
    const res = await fetch(endpoint, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'OmniLocalConnect/2.5' },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string; url?: string }>;
    };
    const items: DiscoveredWebEntity[] = [];
    for (const row of data.search ?? []) {
      const candidateUrl = row.url
        ? row.url.startsWith('//')
          ? `https:${row.url}`
          : row.url
        : row.concepturi ?? '';
      const safe = sanitizeExternalUrl(candidateUrl);
      const id = row.id ? String(row.id).toLowerCase() : '';
      if (!safe || !row.label || !id) continue;
      items.push({
        canonicalDomain: `wikidata.org/wiki/${id}`,
        name: String(row.label).trim().slice(0, 80),
        verifiedUrl: safe,
        summary: String(row.description ?? 'Entité référencée en ligne (non revendiquée sur Omni).').trim().slice(0, 180),
        category: 'Référence Web',
        sourceProvider: 'wikidata',
        status: 'unclaimed',
      });
    }
    return items.slice(0, 4);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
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
    if (data.AbstractURL && data.Heading) {
      const verifiedUrl = sanitizeExternalUrl(data.AbstractURL);
      const domain = verifiedUrl ? extractCanonicalDomain(verifiedUrl) : null;
      if (verifiedUrl && domain) {
        out.push({
          canonicalDomain: domain,
          name: data.Heading.trim().slice(0, 80),
          verifiedUrl,
          summary: (data.AbstractText || `Fiche en ligne pour ${data.Heading}.`).trim().slice(0, 180),
          category: 'Web',
          sourceProvider: 'duckduckgo',
          status: 'unclaimed',
        });
      }
    }
    for (const topic of (data.RelatedTopics ?? []).slice(0, 4)) {
      if (!topic.FirstURL || !topic.Text) continue;
      const verifiedUrl = sanitizeExternalUrl(topic.FirstURL);
      const domain = verifiedUrl ? extractCanonicalDomain(verifiedUrl) : null;
      if (!verifiedUrl || !domain) continue;
      out.push({
        canonicalDomain: domain,
        name: topic.Text.split(' - ')[0].trim().slice(0, 80),
        verifiedUrl,
        summary: topic.Text.trim().slice(0, 180),
        category: 'Web',
        sourceProvider: 'duckduckgo',
        status: 'unclaimed',
      });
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
 * 2) Falls back seamlessly to open key-less Web APIs (DuckDuckGo + Wikidata) if Gemini is unset or unavailable.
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

  const [ddg, wiki] = await Promise.all([discoverViaDuckDuckGo(query), discoverViaWikidata(query)]);
  const combined = dedupeByDomain([...ddg, ...wiki]).slice(0, 6);
  if (combined.length > 0) {
    return { entities: combined, providerUsed: 'open_web', degraded: geminiFailed };
  }

  return { entities: [], providerUsed: 'none', degraded: geminiFailed };
}
