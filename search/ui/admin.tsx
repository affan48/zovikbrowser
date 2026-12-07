
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Database, Globe2, ListTodo, Play, RefreshCw, Trash2 } from 'lucide-react';
import { Brand } from './brand';

interface Seed { url: string; enabled: boolean; interval_hours: number; next_due: number }
interface Job { id: number; status: string; created: number; report: Record<string, number | string | Record<string, number>> }
interface Snapshot { documents: number; seeds: Seed[]; jobs: Job[] }

async function adminRequest(path: string, token: string, init?: RequestInit) {
  const response = await fetch('/api/admin/' + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + token, ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { detail?: unknown } | null;
    throw new Error(typeof payload?.detail === 'string' ? payload.detail : 'The service could not complete this request.');
  }
  return response;
}

const date = (seconds: number) => seconds ? new Date(seconds * 1000).toLocaleString() : 'Due now';

export function Admin() {
  const [credentials, setCredentials] = useState('');
  const [token, setToken] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [interval, setIntervalHours] = useState(168);
  const [enabled, setEnabled] = useState(true);

  async function refresh(key: string) {
    const response = await adminRequest('status', key);
    setSnapshot(await response.json() as Snapshot);
  }

  const activeJob = snapshot?.jobs.some((job) => job.status === 'queued' || job.status === 'running');
  useEffect(() => {
    if (!token) return;
    const interval = window.setInterval(() => {
      void refresh(token).catch(() => { /* Manual refresh exposes service errors. */ });
    }, activeJob ? 2500 : 15000);
    return () => clearInterval(interval);
  }, [activeJob, token]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const key = credentials.trim();
      await refresh(key);
      setToken(key);
      setCredentials('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string, init?: RequestInit) {
    setBusy(true);
    setMessage('');
    try {
      if (init) await adminRequest(path, token, init);
      await refresh(token);
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The action failed.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const ok = await act('seeds', { method: 'PUT', body: JSON.stringify({ url, enabled, interval_hours: interval }) });
    if (ok) {
      setUrl('');
      setEnabled(true);
      setIntervalHours(168);
    }
  }

  return <div className="search-app">
    <header className="top"><Brand /><a href="/search">Search</a></header>
    <main className="admin-layout">
      <div className="admin-head"><div><h1>Search administration</h1><p>Manage seeds and inspect ZOVIKBot crawl reports.</p></div>
        {token && <button type="button" onClick={() => { location.reload(); }}>Lock dashboard</button>}
      </div>
      {message && <p className="message" role="alert">{message}</p>}
      {!snapshot || !token ? <form className="admin-card login" onSubmit={(event) => void login(event)}>
        <label>Administrator token<input autoComplete="off" type="password" required value={credentials}
          onChange={(event) => setCredentials(event.target.value)} /></label>
        <button className="primary" disabled={busy} type="submit">Unlock</button>
      </form> : <>
        <div className="metrics">
          <div><Database size={18} /> <span>Indexed pages</span><strong>{snapshot.documents.toLocaleString()}</strong></div>
          <div><Globe2 size={18} /> <span>Enabled seeds</span><strong>{snapshot.seeds.filter((seed) => seed.enabled).length}</strong></div>
          <div><ListTodo size={18} /> <span>Latest crawl</span><strong>{snapshot.jobs[0]?.status ?? 'None'}</strong></div>
        </div>
        <section className="admin-card">
          <div className="admin-head"><h2>Seed websites</h2></div>
          <form className="seed-form" onSubmit={(event) => void save(event)}>
            <label>Public website URL<input type="url" required maxLength={2048} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://example.com/" /></label>
            <label>Interval (hours)<input type="number" min={24} max={8760} required value={interval}
              onChange={(event) => setIntervalHours(event.target.valueAsNumber)} /></label>
            <label className="check"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Enabled</label>
            <button className="primary" disabled={busy} type="submit">Save seed</button>
          </form>
          {!snapshot.seeds.length ? <p className="summary">No seeds configured.</p> : <ul className="seeds">
            {snapshot.seeds.map((seed) => <li key={seed.url}><div><strong>{seed.url}</strong>
              <span>{seed.enabled ? 'Next crawl ' + date(seed.next_due) : 'Disabled'} · every {seed.interval_hours}h</span></div>
              <button disabled={busy} type="button" onClick={() => { setUrl(seed.url); setEnabled(Boolean(seed.enabled)); setIntervalHours(seed.interval_hours); }}>Edit</button>
              <button disabled={busy} type="button" aria-label={'Remove ' + seed.url} onClick={() => {
                void act('seeds?' + new URLSearchParams({ url: seed.url }), { method: 'DELETE' });
              }}><Trash2 size={15} /></button></li>)}
          </ul>}
        </section>
        <section className="admin-card">
          <div className="admin-head"><h2>Crawl reports</h2><div className="actions">
            <button disabled={busy} onClick={() => void act('status')}><RefreshCw size={15} /> Refresh</button>
            <button disabled={busy || activeJob || !snapshot.seeds.some((seed) => seed.enabled)} className="primary"
              onClick={() => void act('crawls', { method: 'POST' })}><Play size={14} /> Queue crawl</button>
          </div></div>
          {!snapshot.jobs.length ? <p className="summary">No crawl reports yet.</p> : <ul className="reports">
            {snapshot.jobs.map((job) => <li key={job.id}><details>
              <summary><strong>Crawl {job.id}</strong> <span>{job.status}</span> <time>{date(job.created)}</time></summary>
              {Object.keys(job.report).length
                ? <dl>{Object.entries(job.report).map(([name, value]) => <div key={name}>
                    <dt>{name.replaceAll('_', ' ')}</dt><dd>{typeof value === 'object'
                      ? Object.entries(value).map(([reason, count]) => reason + ' (' + count + ')').join(', ') || 'None'
                      : value}</dd>
                  </div>)}</dl>
                : <p>Statistics appear when the worker finishes this crawl.</p>}
            </details></li>)}
          </ul>}
        </section>
      </>}
    </main>
  </div>;
}
