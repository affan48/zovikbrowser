
import { lazy, Suspense, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownRight, ArrowLeft, ArrowRight, Search as SearchIcon } from 'lucide-react';
const Admin = lazy(() => import('./admin').then((module) => ({ default: module.Admin })));
import { Brand } from './brand';
import './styles.css';

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  license?: string;
  credit?: string;
}
interface ResultPage {
  total: number;
  page: number;
  size: number;
  results: SearchResult[];
  suggestion?: string;
  expanded?: boolean;
  coverage?: 'pending' | 'prohibited' | 'unreachable';
}

function highlighted(text: string, query: string) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return text.split(/([\p{L}\p{N}]+)/u).map((part, index) =>
    terms.has(part.toLowerCase()) ? <mark key={index}>{part}</mark> : part);
}

function SearchRoute() {
  const [address, setAddress] = useState(location.href);
  useEffect(() => {
    const change = () => setAddress(location.href);
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  return <Search key={address} address={address} />;
}

function Search({ address }: { address: string }) {
  const url = new URL(address);
  const params = new URLSearchParams(url.hash ? url.hash.slice(1) : url.search);
  const literal = params.get('literal') === '1';
  const query = (params.get('q') ?? '').trim();
  const pageValue = Number(params.get('page') ?? 1);
  const page = Number.isInteger(pageValue) && pageValue >= 1 && pageValue <= 1000 ? pageValue : 1;
  const [data, setData] = useState<ResultPage>();
  const [duration, setDuration] = useState<number>();
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(query);
  const [attempt, setAttempt] = useState(0);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [chosen, setChosen] = useState(-1);
  const [suggestions, setSuggestions] = useState<{ draft: string; values: string[] }>();
  useEffect(() => {
    if (draft.trim().length < 2 || draft === query || draft.length > 100) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetch('/api/suggest', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: draft }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(1500)]),
      }).then(async (response) => {
        if (!response.ok) return;
        const data = await response.json() as { suggestions: string[] };
        if (!controller.signal.aborted) setSuggestions({ draft, values: data.suggestions });
      }).catch(() => {});
    }, 125);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [draft, query]);

  useEffect(() => {
    if (!query || query.length > 512) return;
    const controller = new AbortController();
    let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const local = location.origin === 'http://127.0.0.1:8742';
    async function load() {
      const started = performance.now();
      try {
        const response = await fetch('/api/search', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: query, page, literal }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (response.status >= 500 || response.status === 429) throw new Error('Search unavailable');
        if (!response.ok) {
          if (!controller.signal.aborted) setError('Search could not be completed.');
          return;
        }
        const results = await response.json() as ResultPage;
        if (controller.signal.aborted) return;
        setDuration(Math.round(performance.now() - started));
        setData(results);
        setError('');
      } catch {
        if (controller.signal.aborted) return;
        setError(local ? 'Waiting to reconnect to ZOVIK Search…' : 'The search service is unavailable. Try again shortly.');
        if (local) timer = setTimeout(() => void load(), Math.min(6000, 500 * 2 ** Math.min(retries++, 4)));
      }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt, literal, page, query]);

  const options = suggestOpen && suggestions?.draft === draft ? suggestions.values.slice(0, 6) : [];
  function openQuery(value: string) {
    if (value.trim()) location.assign('/search#' + new URLSearchParams({ q: value.trim() }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    openQuery(options[chosen] ?? draft);
  }

  const linkTo = (target: number, strict = literal) => '/search#' +
    new URLSearchParams({ q: query, page: String(target), ...(strict ? { literal: '1' } : {}) });
  return <div className="search-app">
    <header className="top"><Brand /></header>
    <main className={'search-layout' + (!query ? ' search-home' : '')}>
      <div className="search-heading">
        <h1>{query ? 'Search results' : 'Search the web'}</h1>
      </div>
      <form className="search-box" onSubmit={submit}>
        <SearchIcon size={20} aria-hidden="true" />
        <input value={draft} maxLength={512} aria-label="Search the web" placeholder="Search the web" autoComplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0}
          aria-controls={options.length ? 'indexed-suggestions' : undefined}
          aria-activedescendant={options[chosen] ? 'indexed-suggestion-' + chosen : undefined}
          onBlur={() => { setSuggestOpen(false); setChosen(-1); }}
          onFocus={() => setSuggestOpen(true)}
          onChange={(event) => { setDraft(event.target.value); setSuggestOpen(true); setChosen(-1); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { setSuggestOpen(false); setChosen(-1); }
            if (!options.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            setChosen((index) => event.key === 'ArrowDown' ? (index + 1) % options.length : index <= 0 ? options.length - 1 : index - 1);
          }} />
        {options.length > 0 && <div className="search-suggestions" id="indexed-suggestions" role="listbox" aria-label="Search suggestions">
          {options.map((value, index) => <div key={value} id={'indexed-suggestion-' + index} role="option"
            aria-selected={index === chosen} onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setChosen(index)} onClick={() => openQuery(value)}>
            <SearchIcon size={15} aria-hidden="true" /><span>{value}</span>
          </div>)}
        </div>}
        <button aria-label="Search" type="submit"><ArrowRight size={19} /></button>
      </form>
      {query.length > 512 ? <p role="alert" className="message">Enter a query of 512 characters or fewer.</p>
        : error ? <div className="message" role="alert"><p>{error}</p>
            <button type="button" onClick={() => { setError(''); setAttempt((current) => current + 1); }}>Retry search</button></div>
        : query && !data ? <p role="status" className="summary">Searching the index…</p>
        : data && <>
          <p className="summary" role="status">{data.total.toLocaleString()} {data.total === 1 ? 'result' : 'results'} in the ZOVIK index{duration !== undefined && <span> / {duration.toLocaleString()} ms</span>}</p>
          {data.expanded && <p className="summary">Showing matches for <strong>{data.suggestion}</strong>. <a href={linkTo(1, true)}>Search for {query} instead</a></p>}
          {!data.total ? <section className="message"><h2>No results found</h2><p>The index has no pages matching “{query}”. Try a shorter or different query.</p>
              {data.suggestion && <p>Did you mean <a href={'/search#' + new URLSearchParams({ q: data.suggestion })}>{data.suggestion}</a>?</p>}
              {data.coverage && <p>{{ pending: 'Indexing for this seed is pending.', prohibited: 'The website prohibits crawling this seed.', unreachable: 'ZOVIKBot could not reach this seed on its last attempt.' }[data.coverage]}</p>}
            </section>
            : !data.results.length ? <section className="message"><h2>No results on this page</h2><p><a href={linkTo(1)}>Return to the first page</a></p></section>
            : <ol className="results">{data.results.map((item) => <li key={item.url}>
              <a href={item.url} rel="noreferrer">
                <span className="result-path"><span className="source-icon"><ArrowDownRight size={15} /></span>
                  <span className="source-address"><strong>{new URL(item.url).hostname.replace(/^www\./, '')}</strong><span>{item.url}</span></span></span>
                <h2>{item.title}</h2>
              </a>
              {item.snippet && <p>{highlighted(item.snippet, data.expanded ? data.suggestion ?? query : query)}</p>}
              {item.license && <Attribution label={item.license} author={item.credit} />}
            </li>)}</ol>}
          {data.total > data.size && <nav className="pagination" aria-label="Search results pages">
            {page > 1 && <a href={linkTo(page - 1)}><ArrowLeft size={15} /> Previous</a>}
            <span>Page {page}</span>
            {page < Math.min(1000, Math.ceil(data.total / data.size)) && <a href={linkTo(page + 1)}>Next <ArrowRight size={15} /></a>}
          </nav>}
        </>}
    </main>
    <footer><span>ZOVIKBot indexes public web pages</span><a href="/admin">Search Console</a></footer>
  </div>;
}

const credits: Record<string, [string, string?]> = {
  'SQLite documentation': ['SQLite documentation - public domain', 'https://www.sqlite.org/copyright.html'],
  'CC BY-SA 4.0': ['Article contributors · CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
  'CC BY 4.0': ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'],
  'MDN CC BY-SA 2.5': ['Mozilla Contributors · CC BY-SA 2.5', 'https://creativecommons.org/licenses/by-sa/2.5/'],
  'OpenStreetMap Wiki CC BY-SA 2.0': ['OpenStreetMap Wiki contributors · CC BY-SA 2.0', 'https://creativecommons.org/licenses/by-sa/2.0/'],
  'Python Software Foundation License': ['Python Software Foundation', 'https://docs.python.org/3/license.html'],
  'PostgreSQL License': ['PostgreSQL Global Development Group and Regents of the University of California', 'https://www.postgresql.org/about/licence/'],
  'Django BSD-3-Clause': ['Django Software Foundation and contributors', 'https://github.com/django/django/blob/main/LICENSE'],
  'U.S. Small Business Administration': ['U.S. Small Business Administration'],
  'U.S. Federal Trade Commission': ['U.S. Federal Trade Commission'],
};

function Attribution({ label, author }: { label: string; author?: string }) {
  const credit = Object.hasOwn(credits, label) ? credits[label] : undefined;
  if (!credit) return null;
  const [name, href] = credit;
  return <p className="result-path">{author && <span>{author}</span>} Excerpt · {href ? <a href={href} rel="noreferrer">{name}</a> : name}</p>;
}

createRoot(document.getElementById('root')!).render(location.pathname === '/admin' ? <Suspense fallback={null}><Admin /></Suspense> : <SearchRoute />);
