import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Globe2, Search } from 'lucide-react';
import { maxSearchPage, maxSearchQuery } from '../shared/browser';
import type { SearchPage, SearchProviderInfo } from '../shared/browser';
import type { Send } from './pages';
import braveLogo from './brave-logo.png?inline';
import './branded-search.css';

type Outcome = { request: string; data?: SearchPage; error?: string; duration?: number };

export default function BrandedSearch({ tabId, query, provider, send }: {
  tabId: number; query: string; provider: SearchProviderInfo | null; send: Send;
}) {
  const [draft, setDraft] = useState(query);
  const [page, setPage] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Outcome>();
  const [suggestions, setSuggestions] = useState<{ draft: string; values: string[] }>();
  const request = page + ':' + attempt;
  const result = settled?.request === request ? settled : undefined;
  const enabled = Boolean(provider);
  const suggest = Boolean(provider?.suggestions);
  const trimmed = draft.trim();
  const complete = suggestions?.draft === trimmed ? suggestions.values : [];

  useEffect(() => {
    if (!enabled || !query) return;
    let active = true;
    const started = performance.now();
    void window.zovik.search(tabId, query, page).then((data) => {
      if (active) setSettled({ request, data, duration: Math.round(performance.now() - started) });
    }).catch((error: unknown) => {
      if (!active) return;
      const message = error instanceof Error
        ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
        : 'Search is temporarily unavailable.';
      setSettled({ request, error: message });
    });
    return () => { active = false; };
  }, [enabled, page, query, request, tabId]);

  useEffect(() => {
    if (!suggest || trimmed === query || trimmed.length < 3) return;
    let active = true;
    const timer = setTimeout(() => {
      void window.zovik.suggest(tabId, trimmed).then((values) => {
        if (active) setSuggestions({ draft: trimmed, values });
      }).catch(() => {});
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [query, suggest, tabId, trimmed]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!trimmed) return;
    if (enabled && trimmed === query) {
      setPage(0);
      setAttempt((current) => current + 1);
    } else {
      void send(enabled ? 'brandedSearch' : 'directGoogleSearch', trimmed);
    }
  }

  function goTo(next: number) {
    setPage(next);
    setAttempt((current) => current + 1);
    document.querySelector('.branded-search')?.scrollTo({ top: 0 });
  }

  return <main className={'branded-search' + (!query ? ' branded-search-home' : '')}>
    <div className="branded-search-content">
      <header className="branded-search-heading">
        <button className="branded-search-mark" type="button" title="ZOVIK Search home" aria-label="ZOVIK Search home"
          onClick={() => { setDraft(''); void send('brandedSearch', ''); }}>Z</button>
        <h1>ZOVIK Search</h1>
      </header>
      <form className="branded-search-form" role="search" onSubmit={submit}>
        <Search size={19} aria-hidden="true" />
        <input aria-label="Search the web" autoComplete="off" list={suggest ? 'branded-search-suggestions' : undefined}
          maxLength={maxSearchQuery} placeholder="Search the web" value={draft} onChange={(event) => setDraft(event.target.value)} />
        {suggest && <datalist id="branded-search-suggestions">{complete.map((value) => <option key={value} value={value} />)}</datalist>}
        <button className="primary" type="submit" disabled={!trimmed}>{enabled ? 'Search' : 'Search with Google'}<ArrowRight size={16} /></button>
      </form>
      {provider?.id === 'brave' && <div className="branded-search-attribution">
        <img src={braveLogo} alt="" /> <span>Powered by Brave</span>
        {suggest && <span className="branded-search-disclosure">Suggestions send what you type to Brave</span>}
      </div>}
      {query && <section aria-label="Search results" className="branded-search-results" aria-busy={!result}>
        {!result ? <p role="status" className="branded-search-summary">Searching the web…</p>
          : result.error ? <div className="branded-search-message" role="alert">
            <h2>Search unavailable</h2><p>{result.error}</p>
            <div className="form-actions">
              <button className="secondary" onClick={() => setAttempt((current) => current + 1)}>Retry</button>
              <button className="secondary" onClick={() => void send('directGoogleSearch', query)}>Search with Google <ArrowUpRight size={14} /></button>
            </div>
          </div>
          : result.data && <>
            <p role="status" className="branded-search-summary">{result.data.results.length} on this page · {result.duration} ms</p>
            {result.data.corrected && <p className="branded-search-correction">Showing results for <strong>{result.data.corrected}</strong>.</p>}
            {result.data.results.length ? <ol>
              {result.data.results.map((item) => <li key={item.url}>
                <div className="branded-search-url">
                  {item.icon ? <img src={item.icon} width={18} height={18} alt="" /> : <Globe2 size={18} aria-hidden="true" />}
                  <span dir="auto">{item.url}</span>
                </div>
                <h2><a href={item.url} onClick={(event) => { event.preventDefault(); void send('navigate', item.url); }}
                  dir="auto">{item.title}</a></h2>
                {item.description && <p dir="auto">{item.description}</p>}
              </li>)}
            </ol> : <div className="branded-search-message"><h2>No results on this page</h2><p>Try a different query.</p></div>}
            {(page > 0 || result.data.more && page < maxSearchPage) && <nav className="branded-search-pagination" aria-label="Search result pages">
              {page > 0 && <button className="secondary" onClick={() => goTo(page - 1)}><ArrowLeft size={16} />Previous</button>}
              <span>Page {page + 1}</span>
              {result.data.more && page < maxSearchPage && <button className="secondary" onClick={() => goTo(page + 1)}>Next<ArrowRight size={16} /></button>}
            </nav>}
          </>}
      </section>}
    </div>
  </main>;
}
