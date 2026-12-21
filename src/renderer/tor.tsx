import { useState } from 'react';
import { ArrowLeft, ArrowRight, Fingerprint, RotateCw, Square, ShieldCheck, Unplug } from 'lucide-react';
import { torToolbarHeight } from '../shared/browser';
import type { BrowserState, TorStatus } from '../shared/browser';
import type { Send } from './pages';
import { IconButton } from './controls';
import './tor.css';

const phaseLabel: Record<TorStatus['phase'], string> = {
  idle: 'Disconnected',
  starting: 'Checking bundle and starting Tor',
  bootstrapping: 'Connecting to the Tor network',
  connected: 'Tor circuit established',
  stopping: 'Disconnecting and clearing the session',
  failed: 'Connection failed',
};

export default function TorPanel({ state, send }: { state: BrowserState; send: Send }) {
  const [draft, setDraft] = useState<string>();
  const tor = state.tor;
  const page = state.torPage;
  const address = draft ?? page?.url ?? '';
  if (!tor) return null;
  const busy = ['starting', 'bootstrapping', 'connected'].includes(tor.phase);
  return <main className="tor-page">
    <form className="tor-address" style={{ height: torToolbarHeight }} onSubmit={(event) => {
      event.preventDefault();
      if (tor.navigationEnabled && !page?.loading && address.trim()) {
        void send('torNavigate', address).then(() => setDraft(undefined));
      }
    }}>
      <IconButton title="Tor back" disabled={!tor.navigationEnabled || !page?.canBack}
        onClick={() => { setDraft(undefined); void send('torBack'); }}><ArrowLeft size={16} /></IconButton>
      <IconButton title="Tor forward" disabled={!tor.navigationEnabled || !page?.canForward}
        onClick={() => { setDraft(undefined); void send('torForward'); }}><ArrowRight size={16} /></IconButton>
      <IconButton title={page?.loading ? 'Stop loading' : 'Reload onion page'} disabled={!tor.navigationEnabled || (!page?.url && !page?.loading)}
        onClick={() => void send(page?.loading ? 'torStop' : 'torReload')}>{page?.loading ? <Square size={16} /> : <RotateCw size={16} />}</IconButton>
      <input id="tor-address" aria-label="Onion address" placeholder="Enter a v3 .onion address" autoComplete="off" spellCheck={false}
        maxLength={4096} disabled={!tor.navigationEnabled} value={address} onChange={(event) => setDraft(event.target.value)} />
      <button className="secondary" disabled={!tor.navigationEnabled || page?.loading || !address.trim()} type="submit">Open</button>
    </form>
    <div className="tor-content">
      {page?.error && <p role="alert">{page.error}</p>}
      <div className="tor-identity"><ShieldCheck size={27} /></div>
      <header>
        <h1>Tor workspace</h1>
        {state.personalTor ? <p role="alert">Personal experiment. IP leak protection and anonymity have not been fully verified. There has been no independent security review. Your IP address or activity could be exposed.</p> :
        <p>Experimental. {tor.navigationEnabled ? 'Pages open in a separate ZOVIK worker window.' : 'Onion browsing stays locked pending leak tests and independent review.'} Tor disconnects after five minutes in the background.</p>}
      </header>
      <section className="tor-card" aria-label="Tor connection">
        <div className="tor-status-row">
          <div>
            <h2 role="status">{phaseLabel[tor.phase]}</h2>
            <p>{tor.message ?? (tor.navigationEnabled ? 'Onion navigation is available.' : state.personalTor ? 'Requires session consent and Windows protection for the entire worker process tree.' : 'Onion navigation is locked pending a protected worker, verified Windows leak tests and independent review.')}</p>
          </div>
          <span className="tor-percent">{tor.progress}%</span>
        </div>
        <progress value={tor.progress} max={100} aria-label="Tor bootstrap progress" />
        <div className="form-actions">
          {busy ? <button className="secondary" onClick={() => void send('torDisconnect')}><Unplug size={16} /> Disconnect</button>
            : <button className="tor-connect" disabled={tor.phase === 'stopping'} onClick={() => void send('torConnect')}>Connect to Tor</button>}
        </div>
      </section>
      <section className="tor-card">
        <h2><Fingerprint size={18} /> Tor security settings</h2>
        <p>Strict mode blocks JavaScript, site permissions, downloads, popups and extensions. Closing the workspace discards its session.</p>
        <p>Chromium exposes different browser fingerprints than Tor Browser. Treat this workspace as experimental and avoid sensitive activity.</p>
      </section>
    </div>
  </main>;
}
