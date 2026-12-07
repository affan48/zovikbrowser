
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Ellipsis, Fullscreen, Globe2, House, Minus, PanelLeft, Plus, RotateCw, Search, SlidersHorizontal, Square, SquareStack, VenetianMask, X } from 'lucide-react';
import { chromeHeight, engines, menuWidth, permissionsWidth, sidebarWidth } from '../shared/browser';
import type { BrowserBridge, BrowserState, Command } from '../shared/browser';
import { IconButton, TabIcon } from './controls';
import { ErrorPage, HomePage } from './pages';
import { MenuPanel, PermissionPanel, Settings, Sidebar } from './panels';
import './style.css';

declare global {
  interface Window { zovik: BrowserBridge; }
}

function Browser() {
  const [state, setState] = useState<BrowserState>();
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  const activeId = useRef(0);

  useEffect(() => {
    function apply(next: BrowserState) {
      if (activeId.current !== next.activeId) editing.current = false;
      activeId.current = next.activeId;
      setState(next);
      if (!editing.current) setAddress(next.tabs.find((tab) => tab.id === next.activeId)?.url ?? '');
    }
    let receivedUpdate = false;
    const unsubscribe = window.zovik.subscribe((next) => { receivedUpdate = true; apply(next); });
    const unlisten = window.zovik.onAddressFocus(() => {
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select(); });
    });
    void window.zovik.state().then((next) => {
      if (!receivedUpdate) apply(next);
    }).catch(() => setNotice('Browser controls are unavailable.'));
    return () => { unsubscribe(); unlisten(); };
  }, []);

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [state?.activeId]);

  async function send(...command: Command) {
    setNotice('');
    try {
      await window.zovik.command(...command);
      return true;
    } catch (error) {
      setNotice(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'This browser action was unavailable.');
      return false;
    }
  }

  function navigate(event: FormEvent) {
    event.preventDefault();
    if (!address.trim()) return;
    editing.current = false;
    setNotice('');
    void window.zovik.navigate(address).catch(() => setNotice('The address could not be submitted.'));
  }

  const active = state?.tabs.find((tab) => tab.id === state.activeId);
  if (!state || !active) return notice && <p role="alert">{notice}</p>;

  const sidebar = state.preferences.sidebar;
  const showPage = Boolean(active.url && !active.error && state.panel !== 'settings');
  const inset = state.panel === 'menu' ? menuWidth : state.panel === 'permissions' ? permissionsWidth : 0;

  return (
    <div className="browser" data-theme={state.preferences.theme} data-private={state.privateMode} data-fullscreen={state.fullscreen}
      style={{ '--chrome-height': chromeHeight + 'px', '--sidebar-width': sidebarWidth + 'px', '--panel-width': inset + 'px' } as React.CSSProperties}>
      {!state.fullscreen && <header className="chrome">
        <div className="titlebar">
          <div className="app-brand" title="ZOVIK Browser"><span className="app-mark">Z</span><span>ZOVIK</span></div>
          <div className="tabs" ref={strip} role="tablist" aria-label="Browser tabs">
            {state.tabs.map((tab) => <div className={'tab-shell ' + (active.id === tab.id ? 'active' : '')} key={tab.id}>
              <button title={tab.title} type="button" className="tab-select" role="tab" aria-selected={active.id === tab.id}
                onClick={() => void send('activate', tab.id)}
                onAuxClick={(event) => { if (event.button === 1) void send('close', tab.id); }}
                onContextMenu={(event) => { event.preventDefault(); void send('activate', tab.id).then(() => send('panel', 'menu')); }}>
                <TabIcon tab={tab} /><span dir="auto">{tab.title}</span>
              </button>
              <IconButton className="tab-close" title={'Close ' + tab.title} onClick={() => void send('close', tab.id)}><X size={13} /></IconButton>
            </div>)}
          </div>
          <IconButton className="new-tab" title="New tab (Ctrl+T)" onClick={() => void send('new', active.id)}><Plus size={18} /></IconButton>
          <div className="drag-space" onDoubleClick={() => void send('maximize')} />
          <div className="window-controls">
            <IconButton title="Minimize window" onClick={() => void send('minimize')}><Minus size={14} /></IconButton>
            <IconButton title={state.maximized ? 'Restore window' : 'Maximize window'} onClick={() => void send('maximize')}>
              {state.maximized ? <SquareStack size={13} /> : <Square size={12} />}
            </IconButton>
            <IconButton title="Close window" className="window-close" onClick={() => void send('closeWindow')}><X size={17} /></IconButton>
          </div>
        </div>
        <div className="toolbar">
          <IconButton title={sidebar ? 'Hide sidebar' : 'Show sidebar'} aria-pressed={sidebar} onClick={() => void send('sidebar')}><PanelLeft size={18} /></IconButton>
          <div className="nav-buttons">
            <IconButton title="Back (Alt+Left)" disabled={!active.canBack} onClick={() => void send('back')}><ArrowLeft size={18} /></IconButton>
            <IconButton title="Forward (Alt+Right)" disabled={!active.canForward} onClick={() => void send('forward')}><ArrowRight size={18} /></IconButton>
            <IconButton title={active.loading ? 'Stop loading' : 'Reload (Ctrl+R)'} disabled={!active.loading && (!active.url || Boolean(active.error && !active.error.retry))}
              onClick={() => void send(active.loading ? 'stop' : 'reload')}>{active.loading ? <X size={18} /> : <RotateCw size={17} />}</IconButton>
            <IconButton title="Home (Alt+Home)" onClick={() => void send('home')}><House size={17} /></IconButton>
          </div>
          <form className="omnibox" onSubmit={navigate}>
            {state.permissionOrigin
              ? <IconButton title="Site permissions" aria-expanded={state.panel === 'permissions'}
                onClick={() => void send('panel', state.panel === 'permissions' ? null : 'permissions')}><SlidersHorizontal size={16} /></IconButton>
              : <span className="omnibox-icon">{active.url ? <Globe2 size={16} /> : <Search size={17} />}</span>}
            <input ref={field} aria-label="Website address" placeholder={'Search ' + engines[state.preferences.engine].name + ' or enter an address'}
              value={address} onChange={(event) => { editing.current = true; setAddress(event.target.value); }}
              onKeyDown={(event) => { if (event.key === 'Escape') { editing.current = false; setAddress(active.url); } }}
              spellCheck={false} autoComplete="off" maxLength={4096} />
          </form>
          {state.privateMode && <button className="private-badge" title="Switch to normal tabs" onClick={() => void send('normal')}><VenetianMask size={17} /> <span>Private</span></button>}
          <IconButton title="Browser menu" aria-expanded={state.panel === 'menu'}
            onClick={() => void send('panel', state.panel === 'menu' ? null : 'menu')}><Ellipsis size={21} /></IconButton>
        </div>
        {active.loading && <div className="load-progress" role="progressbar" aria-label="Loading page" />}
      </header>}
      <div className={'browser-body' + (sidebar && !state.fullscreen ? ' with-sidebar' : '') + (inset ? ' with-panel' : '')}>
        {sidebar && !state.fullscreen && <Sidebar state={state} send={send} />}
        <div className="site-area">
          {!showPage && (state.panel === 'settings' ? <Settings state={state} send={send} />
            : active.error ? <ErrorPage error={active.error} send={send} />
            : <HomePage key={active.id} state={state} send={send} />)}
          {state.fullscreen && !showPage && <IconButton className="exit-fullscreen" title="Exit fullscreen (F11)" onClick={() => void send('fullscreen')}><Fullscreen size={17} /></IconButton>}
        </div>
        {state.panel === 'menu' && !state.fullscreen && <MenuPanel state={state} active={active} send={send} />}
        {state.panel === 'permissions' && !state.fullscreen && <PermissionPanel state={state} send={send} />}
      </div>
      {notice && <div className="notice" role="alert"><span>{notice}</span><IconButton title="Dismiss message" onClick={() => setNotice('')}><X size={14} /></IconButton></div>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Browser />);
