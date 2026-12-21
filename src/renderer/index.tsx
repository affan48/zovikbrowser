
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowRight, Ellipsis, Fullscreen, Globe2, House, Minus, PanelLeft, Plus, RotateCw, Search, Shield, SlidersHorizontal, Square, SquareStack, Unplug, VenetianMask, X } from 'lucide-react';
import { chromeHeight, engines, maxTorTabs, menuWidth, permissionsWidth, sidebarWidth } from '../shared/browser';
import type { BrowserBridge, BrowserState, Command } from '../shared/browser';
import { suggestionLabel } from './suggestion-label';
import { IconButton, TabIcon } from './controls';
import { ErrorPage, HomePage } from './pages';
import { MenuPanel, PermissionPanel, Settings, Sidebar } from './panels';
import './style.css';

const DownloadPanel = lazy(() => import('./downloads'));
const ShieldPanel = lazy(() => import('./shield'));
const ExtensionPanel = lazy(() => import('./extensions'));
const Library = lazy(() => import('./library'));
const BrandedSearch = lazy(() => import('./branded-search'));
const PerformancePanel = lazy(() => import('./performance-panel'));
const TorPanel = lazy(() => import('./tor'));

declare global {
  interface Window { zovik: BrowserBridge; }
}

function Browser() {
  const [state, setState] = useState<BrowserState>();
  const [address, setAddress] = useState('');
  const [focused, setFocused] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [indexed, setIndexed] = useState<{ query: string; values: string[] }>();
  const suggestionTab = state?.activeId;
  const canSuggest = state?.preferences.engine === 'zovik' && !state.privateMode && state.panel !== 'tor';
  const [notice, setNotice] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const editing = useRef(false);
  const draggedTab = useRef<number | null>(null);
  const activeId = useRef(0);

  useEffect(() => {
    function apply(next: BrowserState) {
      if (activeId.current !== next.activeId) { editing.current = false; setFocused(false); setIndexed(undefined); setSelected(-1); }
      activeId.current = next.activeId;
      setState(next);
      const current = next.tabs.find((tab) => tab.id === next.activeId);
      if (!editing.current) setAddress(current?.searchQuery ?? current?.url ?? '');
    }
    let receivedUpdate = false;
    const unsubscribe = window.zovik.subscribe((next) => { receivedUpdate = true; apply(next); });
    const unlisten = window.zovik.onAddressFocus(() => {
      requestAnimationFrame(() => {
        const address = field.current ?? document.querySelector<HTMLInputElement>('#tor-address');
        address?.focus();
        address?.select();
      });
    });
    void window.zovik.state().then((next) => {
      if (!receivedUpdate) apply(next);
    }).catch(() => setNotice('Browser controls are unavailable.'));
    return () => { unsubscribe(); unlisten(); };
  }, []);

  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [state?.activeId, state?.panel, state?.torActiveId]);

  const currentText = address.trim().toLowerCase();
  useEffect(() => {
    if (!focused || !editing.current || !canSuggest || suggestionTab === undefined ||
        currentText.length < 2 || currentText.length > 100) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function suggest(tab: number, second = false) {
      const values = await window.zovik.suggest(tab, currentText).catch(() => []);
      if (cancelled || tab !== activeId.current || !editing.current) return;
      setIndexed({ query: currentText, values });
      if (!values.length && !second && !state?.preferences.searchOrigin) {
        retry = setTimeout(() => void suggest(tab, true), 600);
      }
    }
    const timer = setTimeout(() => void suggest(suggestionTab), 125);
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(retry); };
  }, [focused, canSuggest, suggestionTab, currentText, state?.preferences.searchOrigin]);
  const shortcuts = state && [...state.preferences.shortcuts, ...state.recentSites].filter((item) =>
    item.name.toLowerCase().includes(currentText) || item.url.toLowerCase().includes(currentText)) || [];
  const choices = focused && editing.current && currentText && !state?.privateMode && !state?.fullscreen
    ? [...new Map([
      ...shortcuts.map((item) => ({ value: item.url, label: item.name, website: true })),
      ...(canSuggest && indexed?.query === currentText ? indexed.values.map((value) => ({ value, label: value, website: false })) : []),
    ].map((item) => [item.value, item])).values()].slice(0, 10) : [];
  const rows = Math.min(choices.length, 6);
  useEffect(() => {
    if (selected >= 0) document.getElementById('zovik-suggestion-' + selected)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  useEffect(() => {
    void window.zovik.command('suggestionRows', rows).catch(() => {});
  }, [rows]);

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
    submitAddress(choices[selected]?.value ?? address);
  }

  function submitAddress(value: string) {
    if (!value.trim()) return;
    editing.current = false;
    setFocused(false);
    setSelected(-1);
    setNotice('');
    void window.zovik.navigate(value).catch(() => setNotice('The address could not be submitted.'));
  }

  const active = state?.tabs.find((tab) => tab.id === state.activeId);
  if (!state || !active) return notice && <p role="alert">{notice}</p>;

  const torMode = state.panel === 'tor';
  const sidebar = state.preferences.sidebar && !torMode;
  const engine = state.privateMode && state.preferences.engine === 'branded' ? 'zovik' : state.preferences.engine;
  const showPage = Boolean(!torMode && active.searchQuery === undefined && active.url && !active.suspended && !active.error && state.panel !== 'settings' && state.panel !== 'performance' && state.panel !== 'library' && state.panel !== 'extensions' && state.panel !== 'downloads' && state.panel !== 'shield');
  const inset = state.panel === 'menu' ? menuWidth : state.panel === 'permissions' ? permissionsWidth : 0;

  return (
    <div className="browser" data-theme={state.preferences.theme} data-private={state.privateMode} data-fullscreen={state.fullscreen}
      style={{ '--chrome-height': chromeHeight + 'px', '--sidebar-width': sidebarWidth + 'px', '--panel-width': inset + 'px' } as React.CSSProperties}>
      {!state.fullscreen && <header className="chrome">
        <div className="titlebar">
          <div className="app-brand" title="ZOVIK Browser"><span className="app-mark" aria-hidden="true"><span className="angular-z" /></span><span>ZOVIK</span></div>
          <div className="tabs" ref={strip} role="tablist" aria-label="Browser tabs">
            {state.tabs.map((tab, index) => <div className={'tab-shell ' + (!torMode && active.id === tab.id ? 'active ' : '') + (tab.pinned ? 'pinned ' : '') + (tab.group ? 'grouped' : '')} key={tab.id}>
              <button draggable
                onDragStart={(event) => {
                  draggedTab.current = tab.id;
                  event.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => { draggedTab.current = null; }}
                onDragOver={(event) => {
                  if (draggedTab.current === null || draggedTab.current === tab.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(event) => {
                  const source = draggedTab.current;
                  if (source === null) return;
                  event.preventDefault();
                  draggedTab.current = null;
                  void send('moveTab', source, tab.id);
                }}
                onKeyDown={(event) => {
                  if (!event.altKey || !event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                  event.preventDefault();
                  const index = state.tabs.indexOf(tab);
                  const neighbor = state.tabs[index + (event.key === 'ArrowLeft' ? -1 : 1)];
                  if (neighbor) void send('moveTab', tab.id, neighbor.id);
                }}
                title={tab.title} type="button" className="tab-select" role="tab" aria-selected={!torMode && active.id === tab.id}
                onClick={() => void send('activate', tab.id)}
                onAuxClick={(event) => { if (event.button === 1) void send('close', tab.id); }}
                onContextMenu={(event) => { event.preventDefault(); void send('activate', tab.id).then(() => send('panel', 'menu')); }}>
                <TabIcon tab={tab} /><span dir="auto">{tab.group && state.tabs[index - 1]?.group !== tab.group && <b className="group-tab-label">{tab.group}</b>}{tab.title}{tab.suspended ? ' · Suspended' : ''}</span>
              </button>
              <IconButton className="tab-close" title={'Close ' + tab.title} onClick={() => void send('close', tab.id)}><X size={13} /></IconButton>
            </div>)}
            {torMode && state.torTabs.map((tab) => <div key={tab.id} className={'tab-shell tor-tab' + (tab.id === state.torActiveId ? ' active' : '')}>
              <button type="button" className="tab-select" role="tab" aria-selected={tab.id === state.torActiveId}
                onClick={() => void send('torActivate', tab.id)}><Shield size={15} /><span>{tab.title}</span></button>
              <IconButton className="tab-close" title="Close Tor tab" onClick={() => void send('torClose', tab.id)}><X size={13} /></IconButton>
            </div>)}
          </div>
          <IconButton className="new-tab" title={torMode ? 'New Tor tab (Ctrl+T)' : 'New tab (Ctrl+T)'}
            disabled={torMode && state.torTabs.length >= maxTorTabs}
            onClick={() => { if (torMode) void send('torNew'); else void send('new', active.id); }}><Plus size={18} /></IconButton>
          <div className="drag-space" onDoubleClick={() => void send('maximize')} />
          <div className="window-controls">
            <IconButton title="Minimize window" onClick={() => void send('minimize')}><Minus size={14} /></IconButton>
            <IconButton title={state.maximized ? 'Restore window' : 'Maximize window'} onClick={() => void send('maximize')}>
              {state.maximized ? <SquareStack size={13} /> : <Square size={12} />}
            </IconButton>
            <IconButton title="Close window" className="window-close" onClick={() => void send('closeWindow')}><X size={17} /></IconButton>
          </div>
        </div>
        {torMode ? <div className="toolbar tor-chrome">
          <IconButton title="Leave Tor workspace" onClick={() => void send('panel', null)}><ArrowLeft size={18} /></IconButton>
          <Shield size={17} /><span role="status">{state.torPage?.loading ? 'Loading onion page…' : state.torPage?.url ? 'Tor circuit established' : 'Tor workspace'}</span>
          <button className="tor-stop" onClick={() => void send('torEmergency')} disabled={state.tor?.phase === 'idle' || state.tor?.phase === 'stopping'}><Unplug size={16} /> Emergency stop</button>
        </div> : <div className="toolbar">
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
            <input ref={field} aria-label="Website address" placeholder={'Search ' + engines[engine].name + ' or enter an address'}
              value={address} role="combobox" aria-autocomplete="list" aria-expanded={choices.length > 0}
              aria-controls={rows ? 'zovik-suggestions' : undefined}
              aria-activedescendant={choices[selected] ? 'zovik-suggestion-' + selected : undefined}
              onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); setSelected(-1); }}
              onChange={(event) => { editing.current = true; setFocused(true); setSelected(-1); setAddress(event.target.value); }}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  editing.current = false;
                  setFocused(false);
                  setSelected(-1);
                  setAddress(active.searchQuery ?? active.url);
                } else if (rows && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
                  event.preventDefault();
                  setSelected((index) => event.key === 'ArrowDown' ? (index + 1) % choices.length : index <= 0 ? choices.length - 1 : index - 1);
                }
              }}
              spellCheck={!state.privateMode} autoComplete="off" maxLength={4096} />
            {rows > 0 && <div className="omnibox-suggestions" id="zovik-suggestions" role="listbox" aria-label="Address suggestions">
              {choices.map((item, index) => <div key={item.value} id={'zovik-suggestion-' + index} className="omnibox-suggestion"
                role="option" aria-selected={index === selected} onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setSelected(index)} onClick={() => submitAddress(item.value)}>
                {item.website ? <Globe2 size={16} /> : <Search size={16} />}
                <span>{suggestionLabel(item.label, currentText)}</span>{item.website && <small>{new URL(item.value).hostname}</small>}
              </div>)}
            </div>}
          </form>
          {state.privateMode && <button className="private-badge" title="Switch to normal tabs" onClick={() => void send('normal')}><VenetianMask size={17} /> <span>Private</span></button>}
          <IconButton title="ZOVIK Shield" aria-expanded={state.panel === 'shield'} onClick={() => void send('panel', state.panel === 'shield' ? null : 'shield')}><Shield size={17} /></IconButton>
          <IconButton title="Browser menu" aria-expanded={state.panel === 'menu'}
            onClick={() => void send('panel', state.panel === 'menu' ? null : 'menu')}><Ellipsis size={21} /></IconButton>
        </div>}
        {!torMode && active.loading && <div className="load-progress" role="progressbar" aria-label="Loading page" />}
      </header>}
      <div className={'browser-body' + (sidebar && !state.fullscreen ? ' with-sidebar' : '') + (inset ? ' with-panel' : '')}>
        {sidebar && !state.fullscreen && <Sidebar state={state} send={send} />}
        <div className="site-area">
          {!showPage && (torMode ? <Suspense fallback={null}><TorPanel key={state.torActiveId} state={state} send={send} /></Suspense>
            : state.panel === 'performance' ? <Suspense fallback={null}><PerformancePanel state={state} send={send} /></Suspense>
            : state.panel === 'downloads' ? <Suspense fallback={null}><DownloadPanel state={state} send={send} /></Suspense>
            : state.panel === 'shield' ? <Suspense fallback={null}><ShieldPanel state={state} send={send} /></Suspense>
            : state.panel === 'extensions' ? <Suspense fallback={null}><ExtensionPanel state={state} send={send} /></Suspense>
            : state.panel === 'library' ? <Suspense fallback={null}><Library state={state} send={send} /></Suspense>
            : state.panel === 'settings' ? <Settings state={state} send={send} />
            : active.searchQuery !== undefined ? <Suspense fallback={<p role="status">Opening ZOVIK Search?</p>}>
                <BrandedSearch key={JSON.stringify([active.id, active.searchQuery])} tabId={active.id}
                  query={active.searchQuery} provider={state.searchProvider} send={send} />
              </Suspense>
            : active.error ? <ErrorPage error={active.error} send={send} />
            : <HomePage key={active.id} state={state} send={send} />)}
          {state.fullscreen && !showPage && <IconButton className="exit-fullscreen" title="Exit fullscreen (F11)" onClick={() => void send('fullscreen')}><Fullscreen size={17} /></IconButton>}
        </div>
        {state.panel === 'menu' && !state.fullscreen && <MenuPanel key={active.id} state={state} active={active} send={send} />}
        {state.panel === 'permissions' && !state.fullscreen && <PermissionPanel state={state} send={send} />}
      </div>
      {notice && <div className="notice" role="alert"><span>{notice}</span><IconButton title="Dismiss message" onClick={() => setNotice('')}><X size={14} /></IconButton></div>}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Browser />);
