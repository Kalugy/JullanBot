import { useState } from 'react';
import { usePreferences } from '../app/PreferencesContext.jsx';

export default function AccountPage() {
  const { preferences, updatePreferences } = usePreferences();
  const [tokenDraft, setTokenDraft] = useState(preferences.localAccessToken);
  const [connection, setConnection] = useState({ server: 'Not checked', token: 'Not checked' });
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');

  async function verifyConnection() {
    setChecking(true);
    setConnection({ server: 'Checking…', token: 'Checking…' });
    try {
      const health = await fetch('/health', { cache: 'no-store' });
      setConnection(current => ({ ...current, server: health.ok ? 'Connected' : 'Unavailable' }));
      if (!health.ok) throw new Error('Local server health check failed.');
      const response = await fetch('/api/local-auth/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenDraft.trim() }), cache: 'no-store',
      });
      setConnection(current => ({ ...current, token: response.ok ? 'Valid' : 'Invalid' }));
      setMessage(response.ok ? 'The local server accepted this token.' : 'Token rejected. Check that it matches LOCAL_ACCESS_TOKEN in the root .env file.');
    } catch (error) {
      setConnection(current => ({ ...current, server: 'Unavailable', token: 'Not verified' }));
      setMessage(error.message || 'Could not reach the local server.');
    } finally { setChecking(false); }
  }

  function saveToken() {
    updatePreferences({ localAccessToken: tokenDraft.trim() });
    setMessage('Token saved in this browser.');
  }

  return <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
    <header className="mb-8"><p className="text-xs font-bold tracking-[.18em] text-sky-800">PREFERENCES</p><h1 className="mt-2 text-4xl font-bold tracking-tight text-slate-950">Account</h1><p className="mt-2 text-slate-600">Local connection and display settings for this browser.</p></header>
    <section className="panel">
      <h2 className="panel-title">Local server connection</h2>
      <p className="mb-4 mt-2 text-sm leading-6 text-slate-600">The local access token is stored in this browser so recordings can authenticate. The OpenAI API key stays on the server in the root <code>.env</code> file and is never sent to the page.</p>
      <label className="field-label">Local access token
        <input className="field-input" type="password" autoComplete="new-password" value={tokenDraft} onChange={event => setTokenDraft(event.target.value)} placeholder="LOCAL_ACCESS_TOKEN from .env" />
      </label>
      <div className="mt-4 flex flex-wrap gap-3"><button className="btn-primary" onClick={saveToken}>Save token</button><button className="btn-secondary" onClick={() => { setTokenDraft(''); updatePreferences({ localAccessToken: '' }); setMessage('Saved token removed from this browser.'); }}>Clear token</button><button className="btn-secondary" onClick={verifyConnection} disabled={checking}>{checking ? 'Checking…' : 'Verify connection'}</button></div>
      <div className="connection-grid mt-4"><span>Local server <b className={connection.server === 'Connected' ? 'status-good' : ''}>{connection.server}</b></span><span>Access token <b className={connection.token === 'Valid' ? 'status-good' : connection.token === 'Invalid' ? 'status-bad' : ''}>{connection.token}</b></span></div>
      {message && <p className="mt-3 text-sm text-slate-600" role="status">{message}</p>}
    </section>
    <section className="panel">
      <h2 className="panel-title">Transcription</h2>
      <label className="field-label mt-4">Realtime transcription model
        <select className="field-input" value={preferences.transcriptionModel} onChange={event => updatePreferences({ transcriptionModel: event.target.value })}>
          <option value="gpt-live-transcribe">GPT Live Transcribe · recommended</option><option value="gpt-4o-mini-transcribe">GPT-4o Mini Transcribe · legacy</option>
        </select>
      </label>
      <p className="mt-2 text-xs leading-5 text-slate-500">Model choice is applied to new sessions. Provider API credentials are configured in the server .env file.</p>
    </section>
    <section className="panel">
      <h2 className="panel-title">Recording permission</h2>
      <label className="mt-4 flex items-start gap-3 text-sm leading-6 text-slate-700">
        <input className="mt-1" type="checkbox" checked={Boolean(preferences.recordingConsent)} onChange={event => updatePreferences({ recordingConsent: event.target.checked })} />
        <span>I have permission to record and transcribe what this microphone can hear, and everyone present has been informed.</span>
      </label>
      <p className="mt-2 text-xs leading-5 text-slate-500">This confirmation is saved in this browser and applies to later microphone sessions.</p>
    </section>
    <section className="panel">
      <h2 className="panel-title">Display</h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <label className="field-label">Theme
          <select className="field-input" value={preferences.appearance} onChange={event => updatePreferences({ appearance: event.target.value })}><option value="light">Light</option><option value="dark">Dark</option></select>
        </label>
        <label className="field-label">Font size
          <select className="field-input" value={preferences.fontSize} onChange={event => updatePreferences({ fontSize: event.target.value })}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select>
        </label>
      </div>
    </section>
  </main>;
}
