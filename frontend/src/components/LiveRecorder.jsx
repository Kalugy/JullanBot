import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePreferences } from '../app/PreferencesContext.jsx';
import { nextPracticePrompt } from '../lib/practicePrompts.js';

function resample(input, sourceRate, targetRate) {
  if (sourceRate === targetRate) return input;
  const output = new Float32Array(Math.floor(input.length * targetRate / sourceRate));
  const ratio = sourceRate / targetRate;
  for (let i = 0; i < output.length; i++) {
    const at = i * ratio;
    const low = Math.floor(at);
    const high = Math.min(low + 1, input.length - 1);
    const part = at - low;
    output[i] = input[low] * (1 - part) + input[high] * part;
  }
  return output;
}

function encodePcm(samples) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = value < 0 ? value * 32768 : value * 32767;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
  return btoa(binary);
}

export default function LiveRecorder({ sessionType, practiceMode, setPracticeMode, prompt, setPrompt, onSaved }) {
  const [title, setTitle] = useState('');
  const { preferences } = usePreferences();
  const consent = Boolean(preferences.recordingConsent);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [status, setStatus] = useState('Microphone is off.');
  const [serverStatus, setServerStatus] = useState('Local server: not connected');
  const [providerStatus, setProviderStatus] = useState('Transcription provider: not connected');
  const [micStatus, setMicStatus] = useState('Microphone: off');
  const [micLevel, setMicLevel] = useState(0);
  const [chunkCount, setChunkCount] = useState(0);
  const [transcript, setTranscript] = useState([]);
  const [taskUpdates, setTaskUpdates] = useState([]);

  const socketRef = useRef(null);
  const streamRef = useRef(null);
  const contextRef = useRef(null);
  const sourceRef = useRef(null);
  const processorRef = useRef(null);
  const silencerRef = useRef(null);
  const activeRef = useRef(false);
  const pendingSamplesRef = useRef(0);
  const chunkCountRef = useRef(0);
  const transcriptItemsRef = useRef(new Map());

  const isEnglish = sessionType === 'english-sessions';

  function cleanupMicrophone() {
    activeRef.current = false;
    if (processorRef.current) { processorRef.current.onaudioprocess = null; processorRef.current.disconnect(); processorRef.current = null; }
    if (sourceRef.current) { sourceRef.current.disconnect(); sourceRef.current = null; }
    if (silencerRef.current) { silencerRef.current.disconnect(); silencerRef.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach(track => track.stop()); streamRef.current = null; }
    if (contextRef.current) { contextRef.current.close().catch(() => {}); contextRef.current = null; }
    setMicStatus('Microphone: off');
    setMicLevel(0);
  }

  function resetControls() {
    cleanupMicrophone();
    setBusy(false);
    setRecording(false);
  }

  function fail(message) {
    setStatus(message);
    resetControls();
    if (socketRef.current && socketRef.current.readyState <= WebSocket.OPEN) socketRef.current.close();
    socketRef.current = null;
  }

  useEffect(() => () => {
    cleanupMicrophone();
    if (socketRef.current && socketRef.current.readyState <= WebSocket.OPEN) socketRef.current.close();
  }, []);

  function connect(config) {
    return new Promise((resolve, reject) => {
      const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${location.host}/live`);
      socketRef.current = socket;
      let ready = false;
      const timer = setTimeout(() => reject(new Error('The local transcription server did not respond.')), 15000);

      socket.onopen = () => {
        setServerStatus('Local server: connected; checking token');
        socket.send(JSON.stringify({ type: 'start', ...config }));
      };
      socket.onmessage = event => {
        let message;
        try { message = JSON.parse(event.data); } catch { return fail('The local server returned an unreadable response.'); }
        if (message.type === 'ready') {
          ready = true;
          clearTimeout(timer);
          setProviderStatus('Transcription provider: connected');
          resolve();
        } else if (message.type === 'diagnostic') {
          if (message.stage === 'auth') setServerStatus(`Local server: ${message.message}`);
          if (message.stage === 'provider') setProviderStatus(`Transcription provider: ${message.message}`);
        } else if (message.type === 'delta' && message.itemId) {
          const current = transcriptItemsRef.current.get(message.itemId) || '';
          transcriptItemsRef.current.set(message.itemId, current + (message.text || ''));
          setTranscript([...transcriptItemsRef.current.values()]);
        } else if (message.type === 'segment' && message.text) {
          transcriptItemsRef.current.set(message.itemId || `segment-${transcriptItemsRef.current.size}`, message.text);
          setTranscript([...transcriptItemsRef.current.values()]);
        } else if (message.type === 'task_updates') {
          setTaskUpdates(message.updates || []);
        } else if (message.type === 'stopping') {
          setStatus('Finishing the last transcript segment and saving notes…');
        } else if (message.type === 'saved') {
          setStatus(`Saved to ${message.file || 'your selected session folder'}.`);
          setServerStatus('Local server: connected');
          resetControls();
          socketRef.current = null;
          void onSaved(message.meetingId);
        } else if (message.type === 'error') {
          clearTimeout(timer);
          const detail = message.stage === 'auth'
            ? `Access denied. Check LOCAL_ACCESS_TOKEN and confirm consent. ${message.message || ''}`
            : message.message || 'Transcription failed.';
          if (!ready) reject(new Error(detail));
          else fail(detail);
        }
      };
      socket.onerror = () => {
        clearTimeout(timer);
        setServerStatus('Local server: connection failed');
        if (!ready) reject(new Error('Could not connect to the local server. Is the backend running?'));
        else fail('The transcription connection failed. Check the local server and retry.');
      };
      socket.onclose = () => {
        clearTimeout(timer);
        if (activeRef.current) fail('The transcription connection closed. The microphone has been stopped.');
      };
    });
  }

  function appendAudio(samples) {
    const socket = socketRef.current;
    if (!activeRef.current || !socket || socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > 1_000_000) return fail('Audio is arriving faster than the local server can send it. Stop and retry.');
    socket.send(JSON.stringify({ type: 'audio', audio: encodePcm(samples) }));
    chunkCountRef.current += 1;
    setChunkCount(chunkCountRef.current);
    pendingSamplesRef.current += samples.length;
    if (pendingSamplesRef.current >= 24_000 * 4) {
      socket.send(JSON.stringify({ type: 'commit' }));
      pendingSamplesRef.current = 0;
    }
  }

  async function start(event) {
    event.preventDefault();
    if (preferences.localAccessToken.trim().length < 5) return setStatus('Add your local access token in Account before starting.');
    if (!consent) return setStatus('Confirm recording permission in Account before starting.');
    if (isEnglish && !prompt.trim()) return setStatus('Choose a practice prompt before starting.');

    setBusy(true);
    setServerStatus('Local server: not connected');
    setProviderStatus('Transcription provider: not connected');
    setMicStatus('Microphone: requesting permission');
    setChunkCount(0);
    chunkCountRef.current = 0;
    pendingSamplesRef.current = 0;
    transcriptItemsRef.current.clear();
    setTranscript([]);
    setTaskUpdates([]);
    try {
      const microphonePromise = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      });
      contextRef.current = new AudioContext({ sampleRate: 24000 });
      const resumePromise = contextRef.current.resume();
      streamRef.current = await microphonePromise;
      setMicStatus('Microphone: permission granted');
      setStatus('Connecting to the transcription provider…');
      await connect({
        token: preferences.localAccessToken.trim(), title: title.trim() || (isEnglish ? 'English practice' : 'Meeting notes'),
        folder: sessionType, model: preferences.transcriptionModel, consent, practiceMode, prompt: isEnglish ? prompt : '',
      });
      await resumePromise;

      sourceRef.current = contextRef.current.createMediaStreamSource(streamRef.current);
      processorRef.current = contextRef.current.createScriptProcessor(4096, 1, 1);
      silencerRef.current = contextRef.current.createGain();
      silencerRef.current.gain.value = 0;
      sourceRef.current.connect(processorRef.current);
      processorRef.current.connect(silencerRef.current);
      silencerRef.current.connect(contextRef.current.destination);
      processorRef.current.onaudioprocess = audioEvent => {
        if (!activeRef.current) return;
        const channel = audioEvent.inputBuffer.getChannelData(0);
        let energy = 0;
        for (let i = 0; i < channel.length; i++) energy += channel[i] * channel[i];
        const level = Math.min(100, Math.round(Math.sqrt(energy / Math.max(1, channel.length)) * 400));
        setMicLevel(level);
        setMicStatus(level > 2 ? 'Microphone: voice/audio detected' : 'Microphone: on; waiting for sound');
        appendAudio(resample(channel, contextRef.current.sampleRate, 24000));
      };
      activeRef.current = true;
      setBusy(false);
      setRecording(true);
      setServerStatus('Local server: authenticated');
      setStatus(isEnglish
        ? 'English practice started. Use the prompt, then stop to review your score and feedback.'
        : 'Meeting transcription started. Task and blocker suggestions are checked about every 30 seconds.');
    } catch (error) {
      cleanupMicrophone();
      if (socketRef.current && socketRef.current.readyState <= WebSocket.OPEN) socketRef.current.close();
      socketRef.current = null;
      setBusy(false);
      setRecording(false);
      const denied = error.name === 'NotAllowedError' || error.name === 'NotFoundError';
      setMicStatus(denied ? 'Microphone: permission denied/unavailable' : 'Microphone: off');
      setStatus(error.message || 'Could not start microphone transcription.');
    }
  }

  function stop() {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return fail('There is no active transcription session to stop.');
    activeRef.current = false;
    if (pendingSamplesRef.current > 0) {
      socket.send(JSON.stringify({ type: 'commit' }));
      pendingSamplesRef.current = 0;
    }
    socket.send(JSON.stringify({ type: 'stop' }));
    cleanupMicrophone();
    setBusy(true);
    setRecording(false);
    setStatus('Microphone stopped. Saving transcript and notes…');
  }

  function sendTaskUpdate(update, patch) {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'review_task_update', id: update.id, ...update, ...patch }));
  }

  function refreshPrompt() {
    setPrompt(nextPracticePrompt(practiceMode, prompt));
  }

  function selectPracticeMode(mode) {
    setPracticeMode(mode);
    setPrompt(nextPracticePrompt(mode));
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-xl font-semibold text-slate-900">{isEnglish ? 'English practice' : 'Live meeting transcription'}</h2>
      {!isEnglish && <p className="mt-3 rounded-lg border-l-4 border-sky-600 bg-sky-50 p-3 text-sm leading-6 text-slate-700">
        Microphone only: this does not join Meet or capture browser audio. Tell everyone present that you are recording and get their permission.
      </p>}
      <form className="mt-5 space-y-4" onSubmit={start}>
        <label className="field-label">Session title
          <input className="field-input" value={title} onChange={event => setTitle(event.target.value)} maxLength={120} placeholder={isEnglish ? 'English practice' : 'Meeting notes'} disabled={busy || recording} />
        </label>
        <p className="text-sm text-slate-500">Saving to <strong>{isEnglish ? 'English sessions' : 'Meeting sessions'}</strong>. <Link className="text-sky-800 underline" to="/account">Settings and connection</Link></p>
        {isEnglish && <div className="space-y-3 rounded-xl bg-slate-50 p-4">
          <p className="text-sm font-semibold text-slate-800">Practice activity</p>
          <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Practice activity">
            <button className={`practice-choice ${practiceMode === 'reading' ? 'practice-choice-active' : ''}`} type="button" aria-pressed={practiceMode === 'reading'} disabled={busy || recording} onClick={() => selectPracticeMode('reading')}>
              <span>Read a short passage aloud</span>
              <span>Read the prompt, then review your transcript.</span>
            </button>
            <button className={`practice-choice ${practiceMode === 'improv' ? 'practice-choice-active' : ''}`} type="button" aria-pressed={practiceMode === 'improv'} disabled={busy || recording} onClick={() => selectPracticeMode('improv')}>
              <span>Answer a question spontaneously</span>
              <span>Respond in your own words, then review feedback.</span>
            </button>
          </div>
          <div className="flex items-center justify-between gap-3"><span className="font-semibold text-slate-800">Practice prompt</span><button className="btn-secondary" type="button" onClick={refreshPrompt} disabled={busy || recording}>New prompt</button></div>
          <p className="whitespace-pre-wrap leading-7 text-slate-700">{prompt}</p>
          <p className="text-xs text-slate-500">Feedback is transcript-based; pronunciation is not scored.</p>
        </div>}
        <div className="flex flex-wrap gap-3">
          <button className="btn-primary" type="submit" disabled={busy || recording}>{busy ? 'Connecting / saving…' : recording ? 'Recording microphone' : 'Start microphone'}</button>
          <button className="btn-secondary" type="button" onClick={stop} disabled={!recording}>Stop and save</button>
        </div>
      </form>
      <p className="mt-4 text-sm text-slate-600" role="status" aria-live="polite">{status}</p>
      <div className="mt-4 grid gap-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
        <span>{serverStatus}</span><span>{providerStatus}</span><span>{micStatus}</span>
        <progress className="w-full accent-sky-700" max="100" value={micLevel} /><span>Audio chunks sent: {chunkCount}</span>
      </div>
      <h3 className="mt-6 font-semibold text-slate-900">Live transcript</h3>
      <pre className="mt-2 max-h-80 min-h-28 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-700">{transcript.join('\n')}</pre>
      {!isEnglish && <section className="mt-6"><h3 className="font-semibold text-slate-900">Live task and blocker suggestions</h3><p className="text-xs text-slate-500">Provisional; extra AI requests are used. Edit or approve suggestions. Nothing is sent to Jira.</p>
        {taskUpdates.length === 0 ? <p className="mt-3 text-sm text-slate-500">No updates or blockers detected yet.</p> : taskUpdates.map(update => <article key={update.id} className="mt-3 rounded-lg border border-slate-200 p-3">
          <span className="text-xs font-semibold uppercase text-slate-500">{update.kind === 'blocker' ? 'Blocker' : 'Progress update'}</span>
          <input className="field-input mt-2" defaultValue={update.taskReference || ''} placeholder="Mentioned task or issue key" onBlur={event => sendTaskUpdate(update, { taskReference: event.target.value })} />
          <input className="field-input mt-2" defaultValue={update.title} aria-label="Suggestion title" onBlur={event => sendTaskUpdate(update, { title: event.target.value })} />
          <textarea className="field-input mt-2 min-h-20" defaultValue={update.details} aria-label="Suggestion details" onBlur={event => sendTaskUpdate(update, { details: event.target.value })} />
          {update.evidence && <p className="mt-2 text-xs text-slate-500">Transcript evidence: “{update.evidence}”</p>}
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={update.status === 'approved'} onChange={event => sendTaskUpdate(update, { status: event.target.checked ? 'approved' : 'suggested' })} />Approve suggestion</label>
        </article>)}
      </section>}
    </section>
  );
}
