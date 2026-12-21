import { ProfilesPanel } from './profiles';
import { useState } from 'react';
import { Bookmark, Download, Pin, Puzzle } from 'lucide-react';

import { ArrowLeft, ChevronRight, Copy, Fullscreen, Globe2, House, Monitor, PanelLeft, Plus, RotateCcw, Settings2, VenetianMask, X } from 'lucide-react';
import { engines, sitePermissions } from '../shared/browser';
import type { BrowserState, Engine, PermissionChoice, TabState, Theme } from '../shared/browser';
import { IconButton, TabIcon } from './controls';
import type { Send } from './pages';

export function Sidebar({ state, send }: { state: BrowserState; send: Send }) {
  return <aside className="sidebar" aria-label="Workspace">
    <div className="section-head"><h2>Workspace</h2>
      <IconButton title="Hide sidebar" onClick={() => void send('sidebar')}><PanelLeft size={16} /></IconButton></div>
    <button className="workspace-switch" onClick={() => void send(state.privateMode ? 'normal' : 'private')}>
      {state.privateMode ? <Globe2 size={16} /> : <VenetianMask size={17} />}
      {state.privateMode ? 'Normal tabs' : state.hasPrivateWorkspace ? 'Private tabs' : 'Private browsing'}<ChevronRight size={14} />
    </button>
    <div className="sidebar-tabs">
      {state.tabs.map((tab) => <button key={tab.id} className={tab.id === state.activeId ? 'selected' : ''}
        aria-current={tab.id === state.activeId ? 'page' : undefined} onClick={() => void send('activate', tab.id)} title={tab.title}>
        <TabIcon tab={tab} /><span>{tab.title}</span>
      </button>)}
    </div>
    <button className="sidebar-new" onClick={() => void send('new', state.activeId)}><Plus size={17} /> New tab</button>
  </aside>;
}

export function MenuPanel({ state, active, send }: { state: BrowserState; active: TabState; send: Send }) {
  const [group, setGroup] = useState(active.group ?? '');
  return <aside className="side-panel browser-menu"  aria-label="Browser menu">
    <div className="section-head"><h2>Browser menu</h2>
      <IconButton title="Close menu" onClick={() => void send('panel', null)}><X size={16} /></IconButton></div>
    <button onClick={() => void send('new', active.id)}><Plus />New tab<kbd>Ctrl T</kbd></button>
    {!state.privateMode && <button disabled={Boolean(active.group)} onClick={() => void send('pinTab', active.id)}><Pin />{active.pinned ? 'Unpin tab' : 'Pin tab'}</button>}
    {!state.privateMode && !active.pinned && <form className="group-editor" onSubmit={(event) => {
      event.preventDefault();
      if (group.trim()) void send('groupTab', active.id, group);
    }}>
      <input aria-label="Tab group name" placeholder="Group name" maxLength={32} value={group} onChange={(event) => setGroup(event.target.value)} />
      <button className="secondary" disabled={!group.trim()} type="submit">Group</button>
      {active.group && <button className="secondary" type="button" onClick={() => { setGroup(''); void send('groupTab', active.id, ''); }}>Ungroup</button>}
    </form>}
    {state.torAvailable && <button onClick={() => void send('panel', 'tor')}><Globe2 />New Tor Tab</button>}
    {state.dataAvailable && <button onClick={() => void send('panel', 'downloads')}><Download />Downloads</button>}
    {state.dataAvailable && <button onClick={() => void send('panel', 'extensions')}><Puzzle />Extensions</button>}
    {state.dataAvailable && <button onClick={() => void send('panel', 'library')}><Bookmark />Library</button>}
    <button onClick={() => void send('newWindow')}><Globe2 />New window<kbd>Ctrl N</kbd></button>
    <button onClick={() => void send('duplicate', active.id)}><Copy />Duplicate tab</button>
    <button disabled={!state.canReopen} onClick={() => void send('reopen')}><RotateCcw />Reopen closed tab<kbd>Ctrl ⇧ T</kbd></button>
    <button onClick={() => { void send('panel', null); void send('close', active.id); }}><X />Close tab<kbd>Ctrl W</kbd></button>
    <hr />
    <button onClick={() => void send('private')}><VenetianMask />New private window<kbd>Ctrl Shift N</kbd></button>
    {state.privateMode && <button onClick={() => void send('normal')}>
      {state.privateMode ? <Globe2 /> : <VenetianMask />}{state.privateMode ? 'Normal tabs' : 'Private browsing'}
    </button>}
    <button onClick={() => { void send('panel', null); void send('sidebar'); }}><PanelLeft />{state.preferences.sidebar ? 'Hide sidebar' : 'Show sidebar'}</button>
    <button onClick={() => void send('fullscreen')}><Fullscreen />Enter fullscreen<kbd>F11</kbd></button>
    <hr />
    <button onClick={() => void send('panel', 'settings')}><Settings2 />Settings</button>
  </aside>;
}

export function Settings({ state, send }: { state: BrowserState; send: Send }) {
  return <main className="settings-page">
    <div className="settings-content">
      <button className="text-button" onClick={() => void send('panel', null)}><ArrowLeft size={16} /> Back to browsing</button>
      <h1>Settings</h1>
      {state.profiles && <ProfilesPanel profiles={state.profiles} send={send} />}
      {state.updates && <section aria-live="polite">
        <h2>ZOVIK Browser {state.updates.version}</h2>
        {state.updates.phase === 'disabled' ? <p>Automatic updates are unavailable in this build.</p> :
          <>
            <p>{state.updates.phase === 'failed' ? 'Update failed. No update was installed.' :
              state.updates.phase === 'downloading' ? 'Downloading ' + state.updates.next + ' ? ' + state.updates.progress + '%' :
              state.updates.phase === 'available' ? 'Version ' + state.updates.next + ' is available.' :
              state.updates.phase === 'ready' ? 'Restart to install ' + state.updates.next :
              state.updates.phase === 'current' ? 'No newer release found.' :
              state.updates.phase === 'checking' ? 'Checking for updates?' : 'Automatic checks enabled'}</p>
            {state.updates.phase === 'ready' ? <button className="secondary" onClick={() => void send('installUpdate')}>Restart to update</button> :
              state.updates.phase === 'available' ? <button className="secondary" onClick={() => void send('downloadUpdate')}>Download update</button> :
              <button className="secondary" disabled={['checking','downloading'].includes(state.updates.phase)} onClick={() => void send('checkUpdates')}>Check for updates</button>}
          </>}
      </section>}
      <div className="form-actions"><button className="secondary" onClick={() => void send('panel', 'performance')}>Performance Manager</button></div>
      <section>
        <h2><Monitor size={18} /> Appearance</h2>
        <label><span>Theme</span>
          <select value={state.preferences.theme} onChange={(event) => void send('theme', event.target.value as Theme)}>
            <option value="dark">Obsidian dark</option><option value="light">Ice light</option>
          </select>
        </label>
        <label><span>Show workspace sidebar</span>
          <input type="checkbox" checked={state.preferences.sidebar} onChange={() => void send('sidebar')} />
        </label>
      </section>
      <section>
        <h2><Globe2 size={18} /> Search</h2>
        <label><span>Default search engine</span>
          <select value={state.preferences.engine} onChange={(event) => void send('engine', event.target.value as Engine)}>
            {Object.entries(engines).filter(([id]) => id !== 'branded' || state.searchProvider).map(([id, engine]) => <option key={id} value={id}>{engine.name}</option>)}
          </select>
        </label>
      </section>
      <section>
        <h2><House size={18} /> Site permissions</h2>
        <p>Use the site controls by the address bar to manage notifications and location for the current site. Choices reset when the workspace ends. Other website permissions are blocked.</p>
      </section>
    </div>
  </main>;
}

export function PermissionPanel({ state, send }: { state: BrowserState; send: Send }) {
  return <aside className="side-panel permission-panel" aria-label="Site permissions">
    <div className="section-head"><h2>Site permissions</h2>
      <IconButton title="Close site permissions" onClick={() => void send('panel', null)}><X size={16} /></IconButton></div>
    <p className="origin">{state.permissionOrigin || 'Site unavailable'}</p>
    {sitePermissions.map((permission) => <label key={permission}>
      <span>{permission === 'notifications' ? 'Notifications' : 'Location'}</span>
      <select disabled={!state.permissionOrigin} value={state.permissions[permission]}
        onChange={(event) => void send('permission', state.permissionOrigin, permission, event.target.value as PermissionChoice)}>
        <option value="default">Default (block)</option><option value="allow">Allow</option><option value="block">Block</option>
      </select>
    </label>)}
    <p>Changes apply to new site requests in this workspace. Reload an open page to refresh its permission state.</p>
  </aside>;
}
