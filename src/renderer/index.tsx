import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { BrowserBridge, BrowserState } from '../shared/browser';
import './style.css';

declare global {
  interface Window {
    zovik: BrowserBridge;
  }
}

function Browser() {
  const [state, setState] = useState<BrowserState>({ url: '', loading: false, error: '' });
  const [address, setAddress] = useState('');
  const [notice, setNotice] = useState('');
  const editing = useRef(false);

  useEffect(() => {
    function apply(next: BrowserState) {
      setState(next);
      if (!editing.current) setAddress(next.url);
    }
    let receivedUpdate = false;
    const unsubscribe = window.zovik.subscribe((next) => {
      receivedUpdate = true;
      apply(next);
    });
    void window.zovik.state().then((next) => {
      if (!receivedUpdate) apply(next);
    }).catch(() => setNotice('The browser controls are unavailable.'));
    return unsubscribe;
  }, []);

  function navigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    editing.current = false;
    setNotice('');
    void window.zovik.navigate(address).catch(() => setNotice('The address could not be submitted.'));
  }

  return (
    <>
      <header className="toolbar flex items-center gap-4 px-4">
        <span className="brand">ZOVIK</span>
        <button type="button" disabled={!state.url || state.loading} onClick={() => {
          void window.zovik.reload().catch(() => setNotice('The page could not be reloaded.'));
        }}>Reload</button>
        <form onSubmit={navigate} className="flex min-w-0 flex-1 gap-2">
          <input aria-label="Website address" placeholder="Enter a website address"
            value={address} onChange={(event) => {
              editing.current = true;
              setAddress(event.target.value);
            }}
            spellCheck={false} autoComplete="off" maxLength={4096} required />
          <button type="submit">Go</button>
        </form>
        <span className="status" role="status">{notice || (state.loading ? 'Loading…' : '')}</span>
      </header>
      <main className="landing grid place-content-center text-center">
        {state.error ? <div role="alert"><h1>Navigation stopped</h1><p>{state.error}</p></div> :
          <div><h1>ZOVIK Browser</h1><p>Enter a website address to begin.</p></div>}
      </main>
    </>
  );
}

createRoot(document.getElementById('root')!).render(<Browser />);

