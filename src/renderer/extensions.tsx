import { ArrowLeft, FolderOpen } from 'lucide-react';
import type { BrowserState } from '../shared/browser';
import type { Send } from './pages';

export default function ExtensionPanel({ state, send }: { state: BrowserState; send: Send }) {
  if (!state.extensions) return null;
  return <main className="settings-page"><div className="settings-content">
    <button className="text-button" onClick={() => void send('panel', null)}><ArrowLeft size={16} /> Back to browsing</button>
    <h1>Extensions</h1>
    <section>
      <p>Supports a limited set of unpacked Manifest V3 content-script extensions in normal tabs.</p>
      <div className="form-actions"><button className="primary" onClick={() => void send('installExtension')}><FolderOpen size={16} /> Load unpacked</button></div>
    </section>
    {state.extensions.map((extension) => <section key={extension.key}>
      <h2>{extension.name}</h2>
      <p>{extension.error || (extension.loaded ? 'Loaded' : 'Disabled')}</p>
      <div className="form-actions">
        <button className="secondary" onClick={() => void send(extension.enabled ? 'disableExtension' : 'enableExtension', extension.key)}>{extension.enabled ? 'Disable' : 'Enable'}</button>
        <button className="secondary" disabled={!extension.enabled} onClick={() => void send('reloadExtension', extension.key)}>Reload</button>
        <button className="secondary" onClick={() => void send('removeExtension', extension.key)}>Remove</button>
      </div>
    </section>)}
  </div></main>;
}
