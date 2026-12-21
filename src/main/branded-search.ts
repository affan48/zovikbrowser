import { maxSearchQuery } from '../shared/browser';
import type { SearchPage, SearchProviderInfo, SearchResult } from '../shared/browser';
import { permitsWebsiteUrl } from './navigation';
import { ensureSearchIsNotOnion } from './omnibox';

export interface SearchProvider {
  info: SearchProviderInfo;
  search(query: string, page: number, signal: AbortSignal): Promise<SearchPage>;
  suggest(query: string, signal: AbortSignal): Promise<string[]>;
}

export function validateSearchQuery(value: unknown, allowEmpty = false) {
  if (typeof value !== 'string' || value.length > maxSearchQuery) throw new Error('Enter up to 600 characters.');
  const query = value.trim();
  if ((!query && !allowEmpty) || (query && query.split(/\s+/u).length > 75)) {
    throw new Error('Enter a search query of up to 75 words.');
  }
  ensureSearchIsNotOnion(query);
  return query;
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? value as Record<string, unknown> : {};

const text = (value: unknown, limit: number) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

export async function readBounded(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Search provider returned an empty response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > limit) throw new Error('Search provider response exceeded its size limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function createSearchProvider(env: NodeJS.ProcessEnv, request: typeof fetch = fetch): SearchProvider | undefined {
  const token = env.ZOVIK_BRAVE_SEARCH_TOKEN?.trim();
  if (env.ZOVIK_SEARCH_PROVIDER !== 'brave' || !token || !/^[!-~]{1,512}$/.test(token)) return;
  const info: SearchProviderInfo = { id: 'brave', suggestions: env.ZOVIK_SEARCH_SUGGEST === '1' };

  async function api(path: string, options: RequestInit, signal: AbortSignal) {
    try {
      const response = await request('https://api.search.brave.com/res/v1/' + path, {
        ...options, redirect: 'error', credentials: 'omit', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(7500)]),
        headers: { Accept: 'application/json', 'X-Subscription-Token': token!, ...options.headers },
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        return { status: response.status, body: {} };
      }
      const payload: unknown = JSON.parse((await readBounded(response, 512 * 1024)).toString('utf8'));
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Invalid JSON payload.');
      }
      return { status: response.status, body: object(payload) };
    } catch {
      throw new Error('Brave Search is temporarily unavailable.');
    }
  }

  async function favicon(value: unknown, signal: AbortSignal) {
    if (typeof value !== 'string' || value.length > 4096) return;
    const url = URL.parse(value);
    if (!url || url.origin !== 'https://imgs.search.brave.com' || url.username || url.password) return;
    try {
      const response = await request(url, {
        redirect: 'error', credentials: 'omit', cache: 'no-store',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1200)]),
      });
      const type = response.headers.get('Content-Type')?.split(';')[0];
      if (response.ok && type && /^image\/(?:png|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(type)) {
        return 'data:' + type + ';base64,' + (await readBounded(response, 24 * 1024)).toString('base64');
      }
      void response.body?.cancel().catch(() => {});
    } catch { /* The result remains usable with a local globe. */ }
  }

  return {
    info,
    async search(query, page, signal) {
      const { status, body } = await api('web/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: query, count: 10, offset: page, text_decorations: false, spellcheck: true, result_filter: ['web'] }),
      }, signal);
      if (status === 401 || status === 403) throw new Error('Brave rejected the Search API credentials or plan.');
      if (status === 429) throw new Error('Brave Search rate limit reached. Try again shortly.');
      if (status !== 200 || body.type !== 'search' || (body.web != null && !Array.isArray(object(body.web).results))) throw new Error('Brave Search is temporarily unavailable.');
      const rows = object(body.web).results;
      const candidates = Array.isArray(rows) ? rows.slice(0, 10) : [];
      const seen = new Set<string>();
      const results = await Promise.all(candidates.flatMap((entry) => {
        const row = object(entry);
        const url = typeof row.url === 'string' && row.url.length <= 4096 && permitsWebsiteUrl(row.url) ? URL.parse(row.url)?.href : undefined;
        const title = text(row.title, 512);
        if (!url || !title || seen.has(url)) return [];
        seen.add(url);
        const result: SearchResult = { title, url, description: text(row.description, 1500) };
        return [favicon(object(row.profile).img, signal).then((icon) => ({ ...result, icon }))];
      }));
      const details = object(body.query);
      const corrected = text(details.altered, 600);
      return { results, more: details.more_results_available === true, corrected: corrected && corrected !== query ? corrected : undefined };
    },
    async suggest(query, signal) {
      if (!info.suggestions || query.length < 3) return [];
      const params = new URLSearchParams({ q: query, count: '5' });
      const { status, body } = await api('suggest/search?' + params, {}, signal);
      if (status !== 200 || !Array.isArray(body.results)) return [];
      return [...new Set(body.results.slice(0, 5).map((item) => text(object(item).query, 600)).filter(Boolean))];
    },
  };
}
