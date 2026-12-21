
import { useEffect, useState } from 'react';
import type { BrowserState, PerformanceProfile } from '../shared/browser';
import type { Send } from './pages';

const number = (value: number | undefined, unit = '') => value === undefined ? 'Unavailable' : value.toLocaleString(undefined, { maximumFractionDigits: 1 }) + unit;

export default function PerformancePanel({ state, send }: { state: BrowserState; send: Send }) {
  const { performance: settings, searchOrigin } = state.preferences;
  const readings = state.performanceMetrics;
  const [host, setHost] = useState('');
  const [origin, setOrigin] = useState(searchOrigin);
  useEffect(() => {
    const sample = () => { void window.zovik.command('performanceSample').catch(() => {}); };
    sample();
    const timer = setInterval(sample, 5000);
    return () => clearInterval(timer);
  }, []);
  return <main className="settings-page"><div className="settings-content">
    <button className="text-button" onClick={() => void send('panel', 'settings')}>Back to settings</button>
    <h1>Performance Manager</h1>
    <section>
      <h2>Resource usage</h2>
      <dl className="resource-grid">
        <dt>Browser working set</dt><dd>{number(readings?.workingSetMiB, ' MiB')}</dd>
        <dt>Browser CPU</dt><dd>{number(readings?.cpuPercent, '%')}</dd>
        <dt>Available system RAM</dt><dd>{number(readings?.freeMiB, ' MiB')}</dd>
        <dt>Power source</dt><dd>{readings ? readings.battery ? 'Battery' : 'External power' : 'Unavailable'}</dd>
        <dt>Live website tabs</dt><dd>{number(readings?.liveTabs)}</dd>
        <dt>Suspended tabs</dt><dd>{number(readings?.suspendedTabs)}</dd>
        <dt>Normal HTTP cache</dt><dd>{number(readings && readings.cacheBytes / 1048576 || (readings ? 0 : undefined), ' MiB')}</dd>
        <dt>Search service</dt><dd>{readings?.search.state ?? 'Unavailable'}</dd>
        <dt>Indexed pages</dt><dd>{number(readings?.search.documents)}</dd>
        <dt>Index storage</dt><dd>{number(readings?.search.storageBytes !== undefined ? readings.search.storageBytes / 1048576 : undefined, ' MiB')}</dd>
        <dt>Crawler</dt><dd>{readings?.search.crawler ?? 'Unavailable'}</dd>
      </dl>
      <button className="secondary" onClick={() => void send('clearCache')}>Clear HTTP cache</button>
    </section>
    <section>
      <h2>Resource saver</h2>
      <label>Profile<select value={settings.profile} onChange={(event) => void send('performanceProfile', event.target.value as PerformanceProfile)}>
        <option value="balanced">Balanced</option><option value="memory">Memory Saver</option><option value="high">High Performance</option>
      </select></label>
      <label>Inactive timeout (minutes)<input className="resource-input" type="number" min="1" max="120" key={settings.inactiveMinutes}
        defaultValue={settings.inactiveMinutes} onBlur={(event) => void send('inactiveMinutes', event.target.valueAsNumber)} /></label>
      <label>Normal HTTP cache limit (MiB)<input className="resource-input" type="number" min="32" max="2048" key={settings.cacheMiB}
        defaultValue={settings.cacheMiB} onBlur={(event) => void send('cacheMiB', event.target.valueAsNumber)} /></label>
      <div className="form-actions">
        {state.tabs.filter((tab) => tab.id !== state.activeId && tab.url && !tab.suspended).map((tab) =>
          <button className="secondary" key={tab.id} onClick={() => void send('suspend', tab.id)}>Suspend {tab.title.slice(0, 38)}</button>)}
      </div>
      <form className="form-actions" onSubmit={(event) => {
        event.preventDefault();
        void send('excludeHost', host.trim().toLowerCase()).then((ok) => { if (ok) setHost(''); });
      }}>
        <input className="resource-input" aria-label="Exclude hostname" placeholder="example.com" value={host} onChange={(event) => setHost(event.target.value)} />
        <button className="secondary" type="submit">Keep site active</button>
      </form>
      <div className="form-actions">{settings.exclusions.map((item) =>
        <button className="secondary" key={item} onClick={() => void send('includeHost', item)}>Remove {item}</button>)}</div>
    </section>
    <section>
      <h2>ZOVIK Search endpoint</h2>
      <form className="form-actions" onSubmit={(event) => { event.preventDefault(); void send('searchOrigin', origin.trim()); }}>
        <input className="resource-input" aria-label="ZOVIK Search origin" placeholder="Local development service"
          value={origin} type="url" maxLength={512} onChange={(event) => setOrigin(event.target.value)} />
        <button className="secondary" type="submit">Save endpoint</button>
      </form>
    </section>
  </div></main>;
}
