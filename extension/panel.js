const $ = id => document.getElementById(id);
const startButton = $('start');
const stopButton = $('stop');
const status = $('status');
const transcript = $('transcript');
const serverState = $('server-state'), providerState = $('provider-state'), audioState = $('audio-state'), audioLevel = $('audio-level'), audioCount = $('audio-count');
const meetingConnection = $('meeting-connection'), refreshButton = $('refresh');
const checkServerButton = $('check-server'), serverCheckResult = $('server-check-result');
const verifyTokenButton = $('verify-token'), tokenCheckResult = $('token-check-result');
const captureContextStatus = $('capture-context-status');
let socket = null;
let listening = false;
let captureActive = false;
let invokedTabId = null;
let samplesSinceCommit = 0;
let audioChunksSent = 0;
let pendingCapture = null;
startButton.disabled = true;

function setCaptureContext(ready, message) {
  captureContextStatus.textContent = `Tab capture: ${message}`;
  captureContextStatus.classList.toggle('ready', ready);
  captureContextStatus.classList.toggle('error', !ready);
  startButton.disabled = !ready || listening;
}

function setStatus(text) { status.textContent = text; }
function setMeetingConnection(text, state = '') {
  meetingConnection.textContent = `Meet listening: ${text}`;
  meetingConnection.classList.remove('connected', 'connecting');
  if (state) meetingConnection.classList.add(state);
}
function setIndicator(element, state, message) {
  const icon = element.querySelector('.server-check-icon');
  element.classList.remove('connected', 'failed');
  if (state) element.classList.add(state);
  icon.textContent = state === 'connected' ? '✓' : state === 'failed' ? '×' : '○';
  element.lastElementChild.textContent = message;
}
function setServerCheckResult(state, message) { setIndicator(serverCheckResult, state, message); }
function setTokenCheckResult(state, message) { setIndicator(tokenCheckResult, state, message); }

async function verifyToken() {
  const token = $('token').value.trim();
  if (!token) { setTokenCheckResult('failed', 'Enter the token from .env first'); return; }
  verifyTokenButton.disabled = true;
  setTokenCheckResult('', 'Checking token…');
  try {
    const response = await fetch('http://127.0.0.1:3000/api/local-auth/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }), cache: 'no-store', signal: AbortSignal.timeout(5000)
    });
    if (response.status === 401) { setTokenCheckResult('failed', 'Invalid token; compare with LOCAL_ACCESS_TOKEN in .env'); return; }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (result.status !== 'valid') throw new Error('Unexpected verification response');
    setTokenCheckResult('connected', 'Token verified');
  } catch (error) {
    const detail = error.name === 'TimeoutError' ? 'request timed out' : (error.message || 'request failed');
    setTokenCheckResult('failed', `Could not verify token (${detail}); check server`);
  } finally { verifyTokenButton.disabled = false; }
}

async function checkServerConnection() {
  checkServerButton.disabled = true;
  setServerCheckResult('', 'Checking server…');
  try {
    const response = await fetch('http://127.0.0.1:3000/health', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = await response.json();
    if (result.status !== 'ok' || result.service !== 'meet-notes-local') throw new Error('Unexpected health response');
    setServerCheckResult('connected', 'Connected to server');
    serverState.textContent = 'Local server: reachable (HTTP health check)';
  } catch (error) {
    const detail = error.name === 'TimeoutError' ? 'request timed out' : (error.message || 'request failed');
    setServerCheckResult('failed', `Not connected to server (${detail})`);
    serverState.textContent = 'Local server: not reachable from extension';
  } finally { checkServerButton.disabled = false; }
}

function stopTabCapture() {
  captureActive = false;
  chrome.runtime.sendMessage({ type: 'STOP_TAB_CAPTURE' }).catch(() => {});
}
function cleanCapture() {
  listening = false;
  stopTabCapture();
  setMeetingConnection('Not connected');
  startButton.disabled = !Number.isInteger(invokedTabId);
  startButton.textContent = 'Start listening';
  stopButton.disabled = true;
}
function showError(message) {
  setStatus(message);
  if (message.toLowerCase().includes('capture') || message.toLowerCase().includes('stream')) {
    audioState.textContent = 'Meet audio: capture failed';
  }
  cleanCapture();
  startButton.textContent = 'Error — retry';
  startButton.classList.add('error');
  if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
  socket = null;
}

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://127.0.0.1:3000/live');
    socket = ws;
    const timer = setTimeout(() => reject(new Error('Local server did not respond. Start it with npm run dev.')), 12000);
    ws.onopen = () => {
      serverState.textContent = 'Local server: connected; checking access token';
      ws.send(JSON.stringify({ type: 'start', token: $('token').value.trim(), title: $('title').value.trim() || 'Live Meet', consent: $('consent').checked }));
    };
    ws.onmessage = event => {
      let message;
      try { message = JSON.parse(event.data); } catch { return showError('The local server returned an unreadable response.'); }
      if (message.type === 'ready') {
        clearTimeout(timer);
        providerState.textContent = 'Transcription provider: connected';
        resolve();
      } else if (message.type === 'diagnostic') {
        if (message.stage === 'auth') serverState.textContent = `Local server: ${message.message}`;
        if (message.stage === 'provider') providerState.textContent = `Transcription provider: ${message.message}`;
      } else if (message.type === 'delta') {
        transcript.textContent += message.text || '';
        transcript.scrollTop = transcript.scrollHeight;
      } else if (message.type === 'segment' && message.text) {
        transcript.textContent += `\n${message.text}\n`;
        transcript.scrollTop = transcript.scrollHeight;
      } else if (message.type === 'saved') {
        setStatus('Transcript and notes saved. Open http://127.0.0.1:3000 to review them.');
        cleanCapture();
        socket = null;
      } else if (message.type === 'stopping') setStatus('Finishing the last transcript segment and saving notes…');
      else if (message.type === 'error') {
        clearTimeout(timer);
        if (message.stage === 'auth') serverState.textContent = `Local server: ${message.message}`;
        if (message.stage === 'provider') providerState.textContent = `Transcription provider: ${message.message}`;
        if (listening) showError(message.message || 'Transcription stopped unexpectedly.');
        else reject(new Error(message.message || 'Could not start transcription.'));
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      serverState.textContent = 'Local server: connection failed';
      reject(new Error('Could not connect to the local server. Check that npm run dev is running.'));
    };
    ws.onclose = () => {
      clearTimeout(timer);
      if (serverState.textContent.includes('connected')) serverState.textContent = 'Local server: disconnected';
      if (listening) showError('Connection closed before saving. Check the server, then retry.');
    };
  });
}

function sendAudio(pcm, level, sampleCount) {
  audioLevel.value = level;
  audioState.textContent = level > 2 ? 'Meet audio: sound detected in this tab' : 'Meet audio: captured; waiting for audible sound';
  if (!listening || !socket || socket.readyState !== WebSocket.OPEN) return;
  if (socket.bufferedAmount > 1_000_000) { showError('Audio stream fell behind. Check your connection, then retry.'); return; }
  socket.send(JSON.stringify({ type: 'audio', audio: pcm }));
  audioChunksSent++;
  audioCount.textContent = `Audio chunks sent: ${audioChunksSent}`;
  samplesSinceCommit += sampleCount;
  if (samplesSinceCommit >= 24_000 * 4) { socket.send(JSON.stringify({ type: 'commit' })); samplesSinceCommit = 0; }
}

async function start() {
  startButton.disabled = true;
  startButton.classList.remove('error');
  startButton.textContent = 'Checking…';
  setMeetingConnection('Checking connection…', 'connecting');
  setStatus('Checking consent, token, and selected Meet tab…');
  providerState.textContent = 'Transcription provider: not connected';
  audioState.textContent = 'Meet audio: checking tab';
  audioLevel.value = 0;
  audioChunksSent = 0;
  audioCount.textContent = 'Audio chunks sent: 0';

  try {
    if (!$('consent').checked) throw new Error('Check the consent box after host approval and attendee notice.');
    if (!$('token').value.trim()) throw new Error('Enter LOCAL_ACCESS_TOKEN from the project .env file.');
    if (!Number.isInteger(invokedTabId)) throw new Error('Click the Meet Notes toolbar icon while the Meet tab is active, then try again.');

    transcript.textContent = '';
    samplesSinceCommit = 0;
    audioState.textContent = 'Meet audio: requesting stream from Chrome';
    setStatus('Requesting the selected Meet tab audio stream…');
    const captureReady = requestTabCapture(invokedTabId);
    try { await captureReady; }
    catch (error) { audioState.textContent = 'Meet audio: capture failed'; throw error; }
    captureActive = true;
    audioState.textContent = 'Meet audio: capture active';
    setMeetingConnection('Audio captured; connecting to transcription…', 'connecting');

    startButton.textContent = 'Connecting…';
    setStatus('Connecting to live transcription…');
    await connect();
    listening = true;
    chrome.runtime.sendMessage({ type: 'FORWARD_CAPTURE_AUDIO', enabled: true }).catch(() => {});
    setMeetingConnection('Connected; listening to this tab', 'connected');
    startButton.textContent = 'Listening';
    stopButton.disabled = false;
    serverState.textContent = 'Local server: authenticated';
    setStatus('Listening live. The Meet tab audio is being sent for transcription.');
    chrome.storage.local.set({ localToken: $('token').value.trim(), meetingTitle: $('title').value.trim() });
  } catch (error) {
    const message = error.message || 'Could not start listening.';
    if (message.includes('Extension has not been invoked for the current page')) {
      showError('Chrome did not grant capture access to the selected Meet tab. Close the panel, activate the Meet tab, click the pinned Meet Notes toolbar icon, wait for the panel to reopen, then click Start listening.');
    } else showError(message);
  }
}

function stop() {
  if (!socket || socket.readyState !== WebSocket.OPEN) return showError('No active transcription connection to stop.');
  listening = false;
  chrome.runtime.sendMessage({ type: 'FORWARD_CAPTURE_AUDIO', enabled: false }).catch(() => {});
  stopTabCapture();
  setMeetingConnection('Stopping and saving…', 'connecting');
  if (samplesSinceCommit > 0) { socket.send(JSON.stringify({ type: 'commit' })); samplesSinceCommit = 0; }
  socket.send(JSON.stringify({ type: 'stop' }));
  stopButton.disabled = true;
  startButton.textContent = 'Saving…';
  setStatus('Stopping audio and saving…');
}

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'OFFSCREEN_READY') {
    invokedTabId = message.tabId;
    setCaptureContext(true, 'Meet tab selected and audio capture is ready');
  } else if (message?.type === 'CAPTURE_STARTED') {
    captureActive = true;
    audioState.textContent = 'Meet audio: capture active';
    if (pendingCapture?.requestId === message.requestId) pendingCapture.resolve();
  } else if (message?.type === 'CAPTURE_FAILED') {
    captureActive = false;
    if (pendingCapture?.requestId === message.requestId) pendingCapture.reject(new Error(message.error || 'Could not capture Meet audio.'));
  } else if (message?.type === 'CAPTURE_STOPPED') {
    captureActive = false;
    audioState.textContent = 'Meet audio: stopped';
    if (listening) showError('Meet tab audio capture ended. Stop and retry from the Meet tab.');
  } else if (message?.type === 'CAPTURE_AUDIO') {
    sendAudio(message.pcm, message.level, message.sampleCount);
  } else if (message?.type === 'CAPTURE_LEVEL') {
    audioLevel.value = message.level;
    audioState.textContent = message.level > 2 ? 'Meet audio: sound detected in this tab' : 'Meet audio: captured; waiting for audible sound';
  }
});

function requestTabCapture(tabId) {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (pendingCapture?.requestId === requestId) pendingCapture = null;
      reject(new Error('Chrome did not finish opening the Meet audio stream. Reload the extension and retry from the Meet tab.'));
    }, 10000);
    const finish = error => {
      clearTimeout(timeout);
      if (pendingCapture?.requestId === requestId) pendingCapture = null;
      if (error) reject(new Error(error)); else resolve();
    };
    pendingCapture = { requestId, resolve: () => finish(), reject: error => finish(error.message) };
    // This message is sent immediately in the button click turn. The worker
    // calls getMediaStreamId before doing any asynchronous work.
    chrome.runtime.sendMessage({ type: 'START_TAB_CAPTURE', tabId, requestId, consent: $('consent').checked })
      .then(result => { if (!result?.ok) finish(result?.error || 'Chrome rejected the capture request.'); })
      .catch(error => finish(error.message || 'Could not contact the extension service worker.'));
  });
}

startButton.addEventListener('click', start);
stopButton.addEventListener('click', stop);
checkServerButton.addEventListener('click', checkServerConnection);
verifyTokenButton.addEventListener('click', verifyToken);
refreshButton.addEventListener('click', async () => {
  refreshButton.disabled = true;
  setStatus('Retrying server, token, and tab-capture checks…');
  await checkServerConnection();
  if ($('token').value.trim()) await verifyToken();
  await refreshCaptureContext();
  if (captureActive && listening && socket?.readyState === WebSocket.OPEN) {
    setMeetingConnection('Connected; listening to this tab', 'connected');
    setStatus('Server and token checks passed; the Meet audio stream is active.');
  } else {
    setMeetingConnection('Not connected');
    if (Number.isInteger(invokedTabId)) setStatus('Server/token checks finished and the active tab is selected. Click Start listening to request Chrome audio capture.');
    else setStatus('Server and token checks finished, but Chrome has not prepared a Meet tab. Click the pinned Meet Notes toolbar icon while the Meet tab is active.');
  }
  refreshButton.disabled = false;
});

async function refreshCaptureContext() {
  setCaptureContext(false, 'checking current Meet tab…');
  try {
    // `tabs.query` can return the active tab ID without the broad `tabs`
    // permission; sensitive URL/title fields are intentionally not requested.
    const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!Number.isInteger(activeTab?.id)) throw new Error('Could not identify the active browser tab.');
    invokedTabId = activeTab.id;
    const result = await chrome.runtime.sendMessage({ type: 'GET_CAPTURE_CONTEXT' });
    if (!result?.ok) {
      setCaptureContext(false, result?.error || 'not authorized for a tab');
      return false;
    }
    setCaptureContext(true, 'active tab selected; click Start listening to request audio capture');
    return true;
  } catch (error) {
    setCaptureContext(false, `setup error — ${error.message}`);
    return false;
  }
}

chrome.storage.local.get(['localToken', 'meetingTitle'], values => {
  if (values.localToken) $('token').value = values.localToken;
  if (values.meetingTitle) $('title').value = values.meetingTitle;
});
void refreshCaptureContext().then(ready => {
  setStatus(ready
    ? 'Capture is prepared for the Meet tab opened from the Meet Notes toolbar icon. Confirm consent and click Start listening.'
    : 'Make Meet active, then click the pinned Meet Notes toolbar icon. Tab capture must be prepared before Start listening is enabled.');
});
setMeetingConnection('Not connected');
