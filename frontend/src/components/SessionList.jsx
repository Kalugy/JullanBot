import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

export default function SessionList({ folder, basePath, refreshKey = 0 }) {
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const response = await fetch('/api/meetings');
      if (!response.ok) throw new Error('Could not load saved sessions.');
      const records = await response.json();
      setSessions(records.filter(record => record.folder === folder));
      setError('');
    } catch (loadError) { setError(loadError.message); }
  }, [folder]);
  useEffect(() => { void refresh(); }, [refresh, refreshKey]);

  async function deleteAll() {
    if (!window.confirm(`Permanently delete all ${folder === 'english-sessions' ? 'English' : 'meeting'} session data?`)) return;
    const response = await fetch(`/api/meetings?folder=${encodeURIComponent(folder)}`, { method: 'DELETE' });
    if (response.ok) void refresh();
  }

  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center justify-between gap-3"><h2 className="panel-title">Saved {folder === 'english-sessions' ? 'English' : 'meeting'} sessions</h2><button className="btn-secondary" onClick={deleteAll} disabled={sessions.length === 0}>Delete all</button></div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {sessions.length === 0 && !error ? <p className="text-sm text-slate-500">No sessions saved yet.</p> : <div className="space-y-2">
        {sessions.map(session => <Link className="session-link" key={session.id} to={`${basePath}/sessions/${session.id}`}>
          <span className="font-medium text-slate-900">{session.title}</span>
          <span className="text-xs text-slate-500">{new Date(session.createdAt).toLocaleString()}</span>
        </Link>)}
      </div>}
    </section>
  );
}
