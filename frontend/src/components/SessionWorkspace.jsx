import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import LiveRecorder from './LiveRecorder.jsx';
import SessionList from './SessionList.jsx';
import { nextPracticePrompt } from '../lib/practicePrompts.js';

export default function SessionWorkspace({ sessionType }) {
  const isEnglish = sessionType === 'english-sessions';
  const basePath = isEnglish ? '/english' : '/meeting';
  const navigate = useNavigate();
  const [practiceMode, setPracticeMode] = useState('reading');
  const [prompt, setPrompt] = useState(() => nextPracticePrompt('reading'));
  const [refreshKey, setRefreshKey] = useState(0);
  const openSession = async id => { setRefreshKey(value => value + 1); navigate(`${basePath}/sessions/${id}`); };

  return <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
    <header className="mb-8">
      <p className="text-xs font-bold tracking-[.18em] text-sky-800">PERSONAL MEETING ASSISTANT</p>
      <h1 className="mt-2 text-4xl font-bold tracking-tight text-slate-950">{isEnglish ? 'English practice' : 'Meeting notes'}</h1>
      <p className="mt-2 text-slate-600">{isEnglish ? 'Read a short passage or answer a question, then review your transcript and feedback.' : 'Record a meeting with permission, then review its transcript, summary, decisions, and suggested actions.'}</p>
    </header>
    <LiveRecorder sessionType={sessionType} practiceMode={practiceMode} setPracticeMode={setPracticeMode} prompt={prompt} setPrompt={setPrompt} onSaved={openSession} />
    <SessionList key={sessionType} folder={sessionType} basePath={basePath} refreshKey={refreshKey} />
    <footer className="mt-10 text-xs leading-5 text-slate-500">Microphone audio is streamed for transcription and is not saved as an audio file. Readable session JSON is saved in <code>data/{sessionType}</code>.</footer>
  </main>;
}
