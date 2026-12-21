import { ArrowLeft, Download, ShieldAlert } from 'lucide-react';
import type { BrowserState, ScanState } from '../shared/browser';
import type { Send } from './pages';

const scanLabel: Record<ScanState, string> = {
  unscanned: 'Awaiting scan', scanning: 'Defender scan in progress',
  'no-threat-reported': 'Defender reported no threat', blocked: 'Detection or scan error. File held.',
  timeout: 'Scan timed out. File held.', unavailable: 'Defender unavailable. File held.', failed: 'Scan or integrity check failed.',
};
const amount = (bytes: number) => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MiB' : (bytes / 1024).toFixed(1) + ' KiB';

export default function DownloadPanel({ state, send }: { state: BrowserState; send: Send }) {
  return <main className="settings-page"><div className="settings-content">
    <button className="text-button" onClick={() => void send('panel', null)}><ArrowLeft size={16} /> Back to browsing</button>
    <h1>Downloads</h1>
    <p>Right-click a website link and choose Download link to quarantine.</p>
    <div className="form-actions"><button className="secondary" onClick={() => void send('panel', 'shield')}>ZOVIK Shield</button></div>
    {state.downloads?.length ? state.downloads.map((item) => <section className="download-card" key={item.id}>
      <h2><Download size={16} /> {item.name}</h2>
      <p>{item.source} · {item.state}</p>
      {item.state === 'downloading' || item.state === 'paused' ? <div className="download-progress">
        <progress aria-label={'Download ' + item.name} max={item.total > 0 ? item.total : undefined}
          value={item.total > 0 ? Math.min(item.received, item.total) : undefined} />
        <p>{amount(item.received)}{item.total > 0 ? ' of ' + amount(item.total) : ''}{item.speed > 0 && item.state === 'downloading' &&
          ' · ' + amount(item.speed) + '/s' + (item.total > item.received ? ' · ' + Math.ceil((item.total - item.received) / item.speed) + ' s remaining' : '')}</p>
      </div> : null}
      {item.state === 'quarantined' && <p>{scanLabel[item.scan]}</p>}
      {item.risky && <p className="download-warning"><ShieldAlert size={16} /> This file type is blocked from export.</p>}
      {item.hash && <details><summary>SHA-256</summary><code>{item.hash}</code></details>}
      <div className="form-actions">
        {item.state === 'downloading' && <button className="secondary" onClick={() => void send('pauseDownload', item.id)}>Pause</button>}
        {(item.state === 'paused' || item.state === 'interrupted') && item.canResume &&
          <button className="secondary" onClick={() => void send('resumeDownload', item.id)}>Resume</button>}
        {(['downloading', 'paused'].includes(item.state) || item.canResume)
          ? <button className="secondary" onClick={() => void send('cancelDownload', item.id)}>Cancel</button>
          : <>
            {item.state === 'quarantined' && item.scan !== 'scanning' &&
              <button className="secondary" onClick={() => void send('scanDownload', item.id)}>Scan with Defender</button>}
            {item.state === 'quarantined' && item.scan === 'no-threat-reported' && !item.risky &&
              <button className="primary" onClick={() => void send('exportDownload', item.id)}>Save checked copy…</button>}
            {item.scan !== 'scanning' && <button className="secondary" onClick={() => void send('discardDownload', item.id)}>Discard</button>}
          </>}
      </div>
    </section>) : <section className="download-card"><p>No downloads in this profile.</p></section>}
  </div></main>;
}
