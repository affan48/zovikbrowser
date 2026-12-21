
import { ArrowRight, ArrowUpRight, GitFork, Globe2, Plus, Pencil, RotateCw, Search, ShieldAlert, SquareCode, VenetianMask, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { engines } from '../shared/browser';
import type { BrowserState, Command, NavigationError, Shortcut } from '../shared/browser';
import { suggestionLabel } from './suggestion-label';
import { IconButton } from './controls';

export type Send = (...command: Command) => Promise<boolean>;

function ShortcutIcon({ item }: { item: Shortcut }) {
  const host = new URL(item.url).hostname;
  if (host === 'github.com') return <GitFork size={23} />;
  if (host === 'developer.mozilla.org') return <SquareCode size={23} />;
  return <Globe2 size={23} />;
}

export function HomePage({ state, send }: { state: BrowserState; send: Send }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [suggestions, setSuggestions] = useState<{ query: string; values: string[] }>();
  const [draft, setDraft] = useState<{ index: number; name: string; url: string } | null>(null);
  const { privateMode, preferences: { engine: savedEngine, shortcuts } } = state;
  const engine = privateMode && savedEngine === 'branded' ? 'zovik' : savedEngine;
  const term = query.trim();
  const options = open && suggestions?.query === term ? suggestions.values.slice(0, 6) : [];
  useEffect(() => {
    if (privateMode || engine !== 'zovik' || !open || term.length < 2 || term.length > 100) return;
    let current = true;
    const timer = setTimeout(() => {
      void window.zovik.suggest(state.activeId, term).then((values) => {
        if (current) setSuggestions({ query: term, values });
      }).catch(() => {});
    }, 125);
    return () => { current = false; clearTimeout(timer); };
  }, [engine, open, privateMode, state.activeId, term]);

  function choose(value: string) {
    setOpen(false);
    if (value.trim()) void send('navigate', value);
  }

  function search(event: FormEvent) {
    event.preventDefault();
    choose(options[selected] ?? query);
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (draft && await send('shortcutSave', draft.index, draft.name, draft.url)) setDraft(null);
  }

  return (
    <main className={'home-page ' + (privateMode ? 'private-home' : '')}>
      <div className="home-content">
        <div className="hero-mark" aria-hidden="true">{privateMode ? <VenetianMask size={29} /> : <span className="angular-z" />}</div>
        <h1>{privateMode ? 'Private browsing' : 'ZOVIK Browser'}</h1>
        {privateMode && <p className="private-copy">This workspace keeps its site data separate and clears it when the last private tab closes. Websites can see your IP address. Your internet provider can still observe network activity. Saved bookmarks and downloaded files may remain. Tor is unavailable.</p>}
        <form className="hero-search" onSubmit={search}>
          <Search size={20} aria-hidden="true" />
          <input spellCheck={!privateMode} aria-label="Search or enter an address" placeholder={'Search ' + engines[engine].name + ' or enter an address'}
            value={query} maxLength={4096} autoComplete="off" role="combobox" aria-autocomplete="list"
            aria-expanded={options.length > 0} aria-controls={options.length ? 'home-suggestions' : undefined}
            aria-activedescendant={options[selected] ? 'home-suggestion-' + selected : undefined}
            onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setSelected(-1); }}
            onChange={(event) => { setQuery(event.target.value); setOpen(true); setSelected(-1); }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') { setOpen(false); setSelected(-1); }
              if (!options.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
              event.preventDefault();
              setSelected((index) => event.key === 'ArrowDown' ? (index + 1) % options.length : index <= 0 ? options.length - 1 : index - 1);
            }} />
          {options.length > 0 && <div className="omnibox-suggestions" role="listbox" id="home-suggestions" aria-label="Search suggestions">
            {options.map((value, index) => <div className="omnibox-suggestion" key={value} id={'home-suggestion-' + index}
              role="option" aria-selected={selected === index} onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSelected(index)} onClick={() => choose(value)}><Search size={16} /><span>{suggestionLabel(value, term)}</span></div>)}
          </div>}
          <IconButton title="Search" disabled={!query.trim()} type="submit"><ArrowRight size={18} /></IconButton>
        </form>
        <div className="home-actions">
          <button type="button" className="text-button" onClick={() => void send(privateMode ? 'normal' : 'private')}>
            <VenetianMask size={16} /> {privateMode ? 'Normal workspace' : 'Private workspace'}
          </button>
          <button type="button" className="text-button" onClick={() => void send('panel', 'settings')}>Appearance</button>
        </div>
        {!privateMode && state.recentSites.length > 0 && <section className="quick-access" aria-label="Frequently visited">
          <div className="section-head"><h2>Frequently visited</h2></div>
          <div className="frequent-sites">{state.recentSites.slice(0, 5).map((site) =>
            <button key={site.url} className="secondary" onClick={() => void send('navigate', site.url)}><Globe2 size={15} />{site.name}</button>)}</div>
        </section>}
        {!privateMode && <section className="quick-access" aria-label="Shortcuts">
          <div className="section-head"><h2>Quick access</h2></div>
          <div className="shortcut-list">
            {shortcuts.map((item, index) => (
              <div className="shortcut-card" key={item.url + index}>
                <button className="shortcut-open" onClick={() => void send('navigate', item.url)}>
                  <span className="shortcut-icon"><ShortcutIcon item={item} /></span>
                  <span className="shortcut-name">{item.name}</span>
                  <ArrowUpRight className="shortcut-arrow" size={13} />
                </button>
                <IconButton className="shortcut-edit" title={'Edit ' + item.name} onClick={() => setDraft({ index, ...item })}><Pencil size={13} /></IconButton>
              </div>
            ))}
            {shortcuts.length < 12 && <button className="shortcut-card shortcut-add" onClick={() => setDraft({ index: shortcuts.length, name: '', url: '' })}>
              <span className="shortcut-icon"><Plus size={21} /></span><span>Add shortcut</span>
            </button>}
          </div>
          {draft && <form className="shortcut-form" onSubmit={(event) => void save(event)}>
            <div className="section-head"><h2>{draft.index === shortcuts.length ? 'Add shortcut' : 'Edit shortcut'}</h2>
              <IconButton title="Cancel editing" onClick={() => setDraft(null)}><X size={16} /></IconButton></div>
            <label>Name<input required maxLength={40} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Website address<input required maxLength={4096} value={draft.url} onChange={(event) => setDraft({ ...draft, url: event.target.value })} /></label>
            <div className="form-actions">
              {draft.index < shortcuts.length && <button type="button" className="secondary" onClick={() => {
                void send('shortcutRemove', draft.index).then((ok) => { if (ok) setDraft(null); });
              }}>Remove</button>}
              <button type="submit" className="primary">Save shortcut</button>
            </div>
          </form>}
        </section>}
      </div>
    </main>
  );
}

export function ErrorPage({ error, send }: { error: NavigationError; send: Send }) {
  return <main className="home-page"><div className="error-page" role="alert">
    <span className="error-mark"><ShieldAlert size={26} /></span>
    <h1>{error.title}</h1><p>{error.message}</p><code>{error.code}</code>
    <div className="form-actions">
      {error.retry && <button className="primary" onClick={() => void send('reload')}><RotateCw size={15} /> Reload page</button>}
      <button className="secondary" onClick={() => void send('home')}>Go to new tab</button>
    </div>
  </div></main>;
}
