import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { highlightCorrections, highlightReading } from '../lib/wordHighlight.js';

const emptyFeedback = { overview: 'Feedback is not available for this session.', strengths: [], corrections: [], tips: [] };

function HighlightedText({ parts, fallback, className = '' }) {
  if (!parts?.length) return <pre className={className}>{fallback}</pre>;
  return <pre className={className}>{parts.map((part, index) => part.status
    ? <span className={part.status === 'ok' ? 'word-ok' : 'word-bad'} key={index}>{part.text}</span>
    : part.text)}</pre>;
}

export default function SessionReviewPage() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [actionItems, setActionItems] = useState([]);
  const [taskUpdates, setTaskUpdates] = useState([]);
  const [status, setStatus] = useState('Loading session…');
  const [busy, setBusy] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [emailDraft, setEmailDraft] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/meetings/${id}`).then(async response => {
      if (!response.ok) throw new Error('Session not found.');
      return response.json();
    }).then(data => {
      if (cancelled) return;
      setSession(data);
      setActionItems(data.notes?.actionItems || []);
      setTaskUpdates(data.notes?.taskUpdates || []);
      setNotesSaved(true);
      setStatus('');
    }).catch(error => { if (!cancelled) setStatus(error.message); });
    return () => { cancelled = true; };
  }, [id]);

  if (!session) return <main className="mx-auto max-w-4xl px-5 py-10"><Link className="text-sm text-sky-800 underline" to={location.pathname.startsWith('/english/') ? '/english' : '/meeting'}>← All sessions</Link><p className="mt-6 text-slate-600">{status}</p></main>;

  const english = session.folder === 'english-sessions';
  const homePath = english ? '/english' : '/meeting';
  if (location.pathname.startsWith('/english/') !== english) return <Navigate to={`${homePath}/sessions/${id}`} replace />;
  const transcript = (session.transcript || []).map(segment => `${segment.speaker ? `[${segment.speaker}] ` : ''}${segment.text}`).join('\n');
  const feedback = session.englishFeedback || emptyFeedback;
  const reading = session.practice?.mode === 'reading';
  const numericScore = Number(feedback.score);
  const score = feedback.score !== null && feedback.score !== undefined && Number.isFinite(numericScore) && numericScore >= 1
    ? Math.max(1, Math.min(100, Math.round(numericScore))) : null;
  const readingHighlight = english && reading ? highlightReading(session.practice?.prompt || '', transcript) : null;
  const spokenHighlight = english
    ? (readingHighlight?.spoken || highlightCorrections(transcript, feedback.corrections))
    : null;

  async function saveReview() {
    setBusy(true);
    setStatus('Saving review…');
    try {
      const response = await fetch(`/api/meetings/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes: { actionItems, taskUpdates } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save review.');
      setSession(result);
      setNotesSaved(true);
      setStatus('Review saved.');
    } catch (error) { setStatus(error.message); }
    finally { setBusy(false); }
  }

  function exportJson() {
    const result = { ...session, notes: { ...session.notes, actionItems, taskUpdates } };
    const url = URL.createObjectURL(new Blob([`${JSON.stringify(result, null, 2)}\n`], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(session.dateStart || session.createdAt).replace(/[:.]/g, '-')}_${session.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function deleteSession() {
    if (!window.confirm('Permanently delete this session data?')) return;
    const response = await fetch(`/api/meetings/${id}`, { method: 'DELETE' });
    if (response.ok) navigate(homePath);
    else setStatus('Could not delete this session.');
  }

  const updateAction = (index, patch) => {
    setNotesSaved(false);
    setActionItems(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };
  const updateTask = (index, patch) => {
    setNotesSaved(false);
    setTaskUpdates(items => items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  async function sendEmail() {
    const recipients = [...new Set(emailDraft.split(/[\s,;]+/).map(item => item.trim()).filter(Boolean))];
    if (!recipients.length) return setStatus('Enter one or more email addresses.');
    setSending(true);
    setStatus('Sending email…');
    try {
      const response = await fetch(`/api/meetings/${id}/email`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: recipients }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not send the email.');
      setStatus(recipients.length === 1 ? 'Email sent.' : `Email sent to ${recipients.length} addresses.`);
    } catch (error) { setStatus(error.message); }
    finally { setSending(false); }
  }

  return (
    <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
      <Link className="text-sm font-medium text-sky-800 hover:underline" to={homePath}>← All sessions</Link>
      <header className="mb-7 mt-5">
        <p className="text-xs font-bold tracking-[.18em] text-sky-800">{english ? 'ENGLISH PRACTICE' : 'MEETING NOTES'}</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-950">{session.title}</h1>
        <p className="mt-2 text-sm text-slate-500">{new Date(session.createdAt).toLocaleString()} · {session.transcriptionModel || 'Transcription model unavailable'}</p>
      </header>

      {english ? <>
        <section className="score-card">
          <strong>{score ?? '—'}<span>/100</span></strong>
          <div><b>{reading ? 'Reference word match' : 'Speaking practice estimate'}</b><p>{feedback.scoreNote || 'A score was not recorded for this earlier session.'}</p></div>
        </section>
        <p className="word-legend"><span className="word-ok">{reading ? 'Matched' : 'No correction flagged'}</span><span className="word-bad">{reading ? 'Different or missed' : 'Suggested correction'}</span></p>
        <div className="compare-grid">
          <section className="compare-card"><h2>{reading ? 'Text to read' : 'Question'}</h2>
            {readingHighlight ? <HighlightedText parts={readingHighlight.reference} fallback="No prompt was saved." /> : <pre>{session.practice?.prompt || 'No prompt was saved.'}</pre>}
          </section>
          <section className="compare-card"><h2>Your transcript</h2><HighlightedText parts={spokenHighlight} fallback="No speech was transcribed." /></section>
        </div>
        <section className="panel"><h2 className="panel-title">Feedback</h2><p className="leading-7 text-slate-700">{feedback.overview}</p>
          <h3 className="subheading">What went well</h3>{feedback.strengths?.length ? <ul className="list-disc space-y-1 pl-5 text-slate-700">{feedback.strengths.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="text-sm text-slate-500">No specific strengths identified.</p>}
          <h3 className="subheading">Suggested improvements</h3>{feedback.corrections?.length ? <div className="space-y-3">{feedback.corrections.map((item, index) => <article className="suggestion-card" key={index}><p><b>You said:</b> {item.original}</p><p><b>More natural:</b> {item.improved}</p><p className="mt-1 text-sm text-slate-600">{item.explanation}</p></article>)}</div> : <p className="text-sm text-slate-500">No clear corrections identified.</p>}
          <h3 className="subheading">Practice tips</h3>{feedback.tips?.length ? <ul className="list-disc space-y-1 pl-5 text-slate-700">{feedback.tips.map((tip, index) => <li key={index}>{tip}</li>)}</ul> : <p className="text-sm text-slate-500">No extra tips for this session.</p>}
        </section>
      </> : <>
        <section className="panel"><h2 className="panel-title">Short summary</h2><p className="leading-7 text-slate-700">{session.notes?.summary || 'No summary was generated.'}</p>
          <h3 className="subheading">Decisions</h3>{session.notes?.decisions?.length ? <ul className="list-disc space-y-1 pl-5 text-slate-700">{session.notes.decisions.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="text-sm text-slate-500">None identified.</p>}
        </section>
        <section className="panel"><h2 className="panel-title">Task progress and blockers</h2>
          {taskUpdates.length ? taskUpdates.map((item, index) => <article className="suggestion-card" key={item.id}>
            <span className="text-xs font-semibold uppercase text-slate-500">{item.kind === 'blocker' ? 'Blocker' : 'Progress update'}</span>
            <input className="field-input mt-2" value={item.taskReference || ''} placeholder="Mentioned task or issue key (if known)" onChange={event => updateTask(index, { taskReference: event.target.value })} />
            <input className="field-input mt-2" value={item.title} aria-label="Update title" onChange={event => updateTask(index, { title: event.target.value })} />
            <textarea className="field-input mt-2 min-h-20" value={item.details} aria-label="Update details" onChange={event => updateTask(index, { details: event.target.value })} />
            {item.evidence && <p className="mt-2 text-xs text-slate-500">Transcript evidence: “{item.evidence}”</p>}
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={item.status === 'approved'} onChange={event => updateTask(index, { status: event.target.checked ? 'approved' : 'suggested' })} />Approve suggestion</label>
          </article>) : <p className="text-sm text-slate-500">No task updates or blockers identified.</p>}
        </section>
        <section className="panel"><h2 className="panel-title">Suggested action items</h2>
          {actionItems.length ? actionItems.map((item, index) => <article className="suggestion-card" key={item.id}>
            <input className="field-input" value={item.title} aria-label="Action item title" onChange={event => updateAction(index, { title: event.target.value })} />
            <div className="mt-2 grid gap-3 sm:grid-cols-2"><input className="field-input" value={item.owner || ''} placeholder="Owner" onChange={event => updateAction(index, { owner: event.target.value })} /><input className="field-input" value={item.dueDate || ''} placeholder="Due date" onChange={event => updateAction(index, { dueDate: event.target.value })} /></div>
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={item.status === 'approved'} onChange={event => updateAction(index, { status: event.target.checked ? 'approved' : 'suggested' })} />Approve action item</label>
          </article>) : <p className="text-sm text-slate-500">No action items identified.</p>}
        </section>
      </>}

      <section className="panel"><h2 className="panel-title">Transcript</h2>
        {english ? <HighlightedText className="whitespace-pre-wrap leading-7 text-slate-700" parts={spokenHighlight} fallback="No speech was transcribed." /> : <pre className="whitespace-pre-wrap leading-7 text-slate-700">{transcript || 'No speech was transcribed.'}</pre>}
      </section>
      <div className="flex flex-wrap gap-3"><button className="btn-primary" onClick={saveReview} disabled={busy || english}>{busy ? 'Saving…' : 'Save review'}</button><button className="btn-secondary" onClick={exportJson}>Export JSON</button><button className="btn-danger" onClick={deleteSession}>Delete session data</button></div>
      {(english || notesSaved) && <section className="panel mt-6">
        <h2 className="panel-title">Send email</h2>
        <p className="mb-4 mt-2 text-sm leading-6 text-slate-600">{english
          ? 'Optional. Send this practice score and feedback to one or more addresses.'
          : 'Optional. Send the saved summary, decisions, and proposed action items to one or more addresses.'}</p>
        <label className="field-label">Recipient emails
          <input className="field-input" type="text" autoComplete="email" value={emailDraft} onChange={event => setEmailDraft(event.target.value)} placeholder="name@example.com, other@example.com" />
        </label>
        <p className="mt-2 text-xs leading-5 text-slate-500">Separate multiple addresses with commas, semicolons, or spaces.</p>
        <div className="mt-4"><button className="btn-primary" onClick={sendEmail} disabled={sending || busy}>{sending ? 'Sending…' : 'Send email'}</button></div>
      </section>}
      {!english && !notesSaved && <p className="mt-4 text-sm text-slate-600">Save the review before sending email.</p>}
      <p className="mt-3 min-h-5 text-sm text-slate-600" role="status">{status}</p>
    </main>
  );
}
