import { useState } from 'react';
import { ArrowLeft, Bookmark, Clock3, FolderPlus, Search, Trash2 } from 'lucide-react';
import type { BrowserState } from '../shared/browser';
import type { Send } from './pages';

export default function Library({ state, send }: { state: BrowserState; send: Send }) {
  const [section, setSection] = useState<'bookmarks' | 'visits' | 'searches'>('bookmarks');
  const [folder, setFolder] = useState(0);
  const [name, setName] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const library = state.library;
  if (!library) return null;
  const active = state.tabs.find((tab) => tab.id === state.activeId);

  return <main className="settings-page"><div className="settings-content">
    <button className="text-button" onClick={() => void send('panel', null)}><ArrowLeft size={16} /> Back to browsing</button>
    <h1>Library</h1>
    <nav className="form-actions" aria-label="Library sections">
      <button className={section === 'bookmarks' ? 'primary' : 'secondary'} onClick={() => setSection('bookmarks')}><Bookmark size={16} /> Bookmarks</button>
      <button className={section === 'visits' ? 'primary' : 'secondary'} onClick={() => setSection('visits')}><Clock3 size={16} /> History</button>
      <button className={section === 'searches' ? 'primary' : 'secondary'} onClick={() => setSection('searches')}><Search size={16} /> Searches</button>
    </nav>
    {section === 'bookmarks' ? <section className="library-entries">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) void send('newFolder', name).then((saved) => { if (saved) setName(''); });
      }}>
        <label><span>New folder</span><input required value={name} onChange={(event) => setName(event.target.value)} maxLength={60} /></label>
        <button className="secondary" type="submit"><FolderPlus size={16} /> Create folder</button>
      </form>
      <label>Folder<select value={folder} onChange={(event) => setFolder(Number(event.target.value))}>
        <option value={0}>Unfiled</option>
        {library.folders.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <div className="form-actions">
        {folder > 0 && <button className="secondary" onClick={() => void send('removeFolder', folder).then((ok) => { if (ok) setFolder(0); })}>Remove folder</button>}
        <button className="primary" disabled={!active?.url || Boolean(active?.error || active?.loading)}
          onClick={() => void send('bookmarkActive', folder)}>Bookmark current page</button>
      </div>
      {library.bookmarks.filter((entry) => (entry.folderId ?? 0) === folder).map((entry) => <div className="library-row" key={entry.id}>
        <button className="text-button" onClick={() => void send('navigate', entry.url)}>{entry.title}</button>
        {library.folders.length > 0 && <select className="library-move" aria-label={'Move ' + entry.title + ' to folder'}
          value={entry.folderId ?? 0} onChange={(event) => void send('moveBookmark', entry.id, Number(event.target.value))}>
          <option value={0}>Unfiled</option>
          {library.folders.map((destination) => <option key={destination.id} value={destination.id}>{destination.name}</option>)}
        </select>}
        <button className="icon-button" title="Remove bookmark" aria-label={'Remove ' + entry.title} onClick={() => void send('removeBookmark', entry.id)}><Trash2 size={16} /></button>
      </div>)}
      {!library.bookmarks.some((entry) => (entry.folderId ?? 0) === folder) && <p>No bookmarks in this folder.</p>}
    </section> : <section className="library-entries">
      {section === 'visits' ? library.visits.map((entry) => <div className="library-row" key={entry.id}>
        <button className="text-button" onClick={() => void send('navigate', entry.url)}>{entry.title || entry.url}</button>
        <time dateTime={new Date(entry.visited).toISOString()}>{new Date(entry.visited).toLocaleDateString()}</time>
        <button className="icon-button" aria-label="Remove visit" onClick={() => void send('removeVisit', entry.id)}><Trash2 size={16} /></button>
      </div>) : library.searches.map((entry) => <div className="library-row" key={entry.id}>
        <span>{entry.query}</span>
        <time dateTime={new Date(entry.visited).toISOString()}>{new Date(entry.visited).toLocaleDateString()}</time>
        <button className="icon-button" aria-label="Remove search" onClick={() => void send('removeSearch', entry.id)}><Trash2 size={16} /></button>
      </div>)}
      {library[section].length === 0 && <p>No history entries.</p>}
      <div className="form-actions">
        {confirmClear ? <>
          <button className="primary" onClick={() => void send('clearHistory').then((ok) => { if (ok) setConfirmClear(false); })}>Clear browsing and search history</button>
          <button className="secondary" onClick={() => setConfirmClear(false)}>Cancel</button>
        </> : <button className="secondary" onClick={() => setConfirmClear(true)}>Clear history…</button>}
      </div>
    </section>}
  </div></main>;
}
