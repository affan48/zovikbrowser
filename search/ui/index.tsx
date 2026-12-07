
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownRight, ArrowLeft, ArrowRight, Search as SearchIcon } from 'lucide-react';
import { Admin } from './admin';
import { Brand } from './brand';
import './styles.css';

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}
interface ResultPage {
  total: number;
  page: number;
  size: number;
  results: SearchResult[];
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
  const query = (params.get('q') ?? '').trim();
  const pageValue = Number(params.get('page') ?? 1);
  const page = Number.isInteger(pageValue) && pageValue >= 1 && pageValue <= 1000 ? pageValue : 1;
  const [data, setData] = useState<ResultPage>();
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(query);

  useEffect(() => {
    if (!query || query.length > 512) return;
    const controller = new AbortController();
    void fetch('/api/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: query, page }), signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('Search could not be completed.');
      setData(await response.json() as ResultPage);
    }).catch(() => {
      if (!controller.signal.aborted) setError('The search service is unavailable. Try again shortly.');
    });
    return () => controller.abort();
  }, [page, query]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) location.assign('/search#' + new URLSearchParams({ q: draft.trim() }));
  }

  const linkTo = (target: number) => '/search#' + new URLSearchParams({ q: query, page: String(target) });
  return <div className="search-app">
    <header className="top"><Brand /></header>
    <main className={'search-layout' + (!query ? ' search-home' : '')}>
      <div className="search-heading">
        <h1>{query ? 'Web results' : 'Search the ZOVIK index'}</h1>
        {!query && <p>Search pages discovered and indexed by ZOVIKBot.</p>}
      </div>
      <form className="search-box" onSubmit={submit}>
        <SearchIcon size={20} aria-hidden="true" />
        <input value={draft} onChange={(event) => setDraft(event.target.value)}
          maxLength={512} aria-label="Search the web" placeholder="Search the web" autoComplete="off" />
        <button aria-label="Search" type="submit"><ArrowRight size={19} /></button>
      </form>
      {query.length > 512 ? <p role="alert" className="message">Enter a query of 512 characters or fewer.</p>
        : error ? <p role="alert" className="message">{error}</p>
        : query && !data ? <p role="status" className="summary">Searching the index…</p>
        : data && <>
          <p className="summary" role="status">{data.total.toLocaleString()} {data.total === 1 ? 'result' : 'results'} in the ZOVIK index</p>
          {!data.total ? <section className="message"><h2>No results found</h2><p>The index has no pages matching “{query}”. Try a shorter or different query.</p></section>
            : !data.results.length ? <section className="message"><h2>No results on this page</h2><p><a href={linkTo(1)}>Return to the first page</a></p></section>
            : <ol className="results">{data.results.map((item) => <li key={item.url}>
              <a href={item.url} rel="noreferrer">
                <span className="result-path"><ArrowDownRight size={15} />{item.url}</span>
                <h2>{item.title}</h2>
              </a>
              {item.snippet && <p>{item.snippet}</p>}
            </li>)}</ol>}
          {data.total > data.size && <nav className="pagination" aria-label="Search results pages">
            {page > 1 && <a href={linkTo(page - 1)}><ArrowLeft size={15} /> Previous</a>}
            <span>Page {page}</span>
            {page < Math.min(1000, Math.ceil(data.total / data.size)) && <a href={linkTo(page + 1)}>Next <ArrowRight size={15} /></a>}
          </nav>}
        </>}
    </main>
    <footer><span>ZOVIKBot indexes public web pages</span><a href="/admin">Administration</a></footer>
  </div>;
}

createRoot(document.getElementById('root')!).render(location.pathname === '/admin' ? <Admin /> : <SearchRoute />);
