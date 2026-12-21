import { LoginPanel } from './profiles';
import { ArrowLeft, LockKeyhole, Shield, ShieldAlert } from 'lucide-react';
import type { BrowserState, Protection } from '../shared/browser';
import type { Send } from './pages';

const connection = {
  https: 'HTTPS connection',
  http: 'Unencrypted HTTP connection',
  blocked: 'Page unavailable or blocked',
  none: 'No active website connection',
};

const policy: Record<Protection, string> = {
  standard: 'Approved HTTP and HTTPS links go to quarantine.',
  enhanced: 'Approved HTTPS downloads go to quarantine. Blocks subrequests to selected advertising and analytics domains.',
  maximum: 'Blocks downloads, selected tracker requests and cross-host cookie headers. Restricts scripts on web pages except configured Search. Reload to apply. Some sites may stop working.',
};

export default function ShieldPanel({ state, send }: { state: BrowserState; send: Send }) {
  const shield = state.shield;
  if (!shield) return null;
  return <main className="settings-page"><div className="settings-content">
    <button className="text-button" onClick={() => void send('panel', null)}><ArrowLeft size={16} /> Back to browsing</button>
    <h1>ZOVIK Shield</h1>
    {state.logins && <LoginPanel key={state.logins.origin} site={state.logins} send={send} />}
    <section>
      <h2><LockKeyhole size={17} /> Connection</h2>
      <p>{connection[shield.connection]}</p>
      {shield.certificate && <dl className="resource-grid">
        <dt>Last observed issuer</dt><dd>{shield.certificate.issuer || 'Unavailable'}</dd>
        <dt>Certificate expiry</dt><dd>{new Date(1000 * shield.certificate.expires).toLocaleDateString()}</dd>
        <dt>Chromium verification</dt><dd>{shield.certificate.verification}</dd>
      </dl>}
      <p>Camera and microphone requests are blocked. Popups and external protocol launches are denied.</p>
      <div className="form-actions">
        <button className="secondary" disabled={!state.permissionOrigin} onClick={() => void send('panel', 'permissions')}>Site permissions</button>
        <button className="secondary" disabled={!shield.siteOrigin} onClick={() => void send('clearSiteData')}>Clear this site’s data…</button>
      </div>
    </section>
    {!state.privateMode && <section>
      <h2><Shield size={17} /> Shield protection</h2>
      <label>Profile <select value={state.preferences.protection} onChange={(event) => void send('protection', event.target.value as Protection)}>
        <option value="standard">Standard</option><option value="enhanced">Enhanced</option><option value="maximum">Maximum</option>
      </select></label>
      <p>{policy[state.preferences.protection]}</p>
      <p>{shield.scanner === 'available' ? 'Defender command-line scanner found. Scans run on request.' : 'Defender command-line scanner unavailable.'}</p>
      {state.dataAvailable && <div className="form-actions"><button className="secondary" onClick={() => void send('panel', 'downloads')}>Open Downloads</button></div>}
    </section>}
    {shield.events.length > 0 && <section><h2>Recent security activity</h2>
      {shield.events.map((entry, index) => <p key={entry.time + ':' + index}>{new Date(entry.time).toLocaleTimeString()} · {entry.message}</p>)}
    </section>}
    <section>
      <h2><ShieldAlert size={17} /> Session</h2>
      {state.torAvailable && <div className="form-actions">
        <button className="secondary" onClick={() => void send('panel', 'tor')}>Open experimental Tor workspace</button>
      </div>}
      <div className="form-actions"><button className="secondary" onClick={() => void send('endSession')}>End browser session…</button></div>
    </section>
  </div></main>;
}
