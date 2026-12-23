let stream = null;
let context = null;
let source = null;
let processor = null;
let requestId = null;
let forwardAudio = false;

function post(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function resample(input, sourceRate, targetRate) {
  if (sourceRate === targetRate) return input;
  const length = Math.floor(input.length * targetRate / sourceRate);
  const output = new Float32Array(length);
  const ratio = sourceRate / targetRate;
  for (let i = 0; i < length; i++) {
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
  let binary = '';
  const bytes = new Uint8Array(pcm.buffer);
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
  }
  return btoa(binary);
}

async function stopCapture(emit = true) {
  const stoppedRequestId = requestId;
  forwardAudio = false;
  if (processor) { processor.onaudioprocess = null; processor.disconnect(); processor = null; }
  if (source) { source.disconnect(); source = null; }
  if (stream) { stream.getTracks().forEach(track => track.stop()); stream = null; }
  if (context) { await context.close().catch(() => {}); context = null; }
  requestId = null;
  if (emit && stoppedRequestId) post({ type: 'CAPTURE_STOPPED', requestId: stoppedRequestId });
}

async function startCapture(streamId, id) {
  if (stream) await stopCapture(false);
  requestId = id;
  try {
    console.info('[capture] opening the user-approved tab stream');
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false
    });
    context = new AudioContext({ sampleRate: 24_000 });
    await context.resume();
    source = context.createMediaStreamSource(stream);
    processor = context.createScriptProcessor(4096, 2, 2);
    source.connect(processor);
    processor.connect(context.destination);
    processor.onaudioprocess = event => {
      if (!requestId) return;
      const input = event.inputBuffer;
      const output = event.outputBuffer;
      const channels = [];
      for (let channel = 0; channel < input.numberOfChannels; channel++) channels.push(input.getChannelData(channel));
      for (let channel = 0; channel < output.numberOfChannels; channel++) {
        output.getChannelData(channel).set(channels[Math.min(channel, channels.length - 1)]);
      }

      const mono = new Float32Array(input.length);
      let energy = 0;
      for (let i = 0; i < input.length; i++) {
        let value = 0;
        for (const channel of channels) value += channel[i];
        mono[i] = value / channels.length;
        energy += mono[i] * mono[i];
      }
      const level = Math.min(100, Math.round(Math.sqrt(energy / Math.max(1, input.length)) * 400));
      if (forwardAudio) {
        const samples = resample(mono, context.sampleRate, 24_000);
        post({ type: 'CAPTURE_AUDIO', pcm: encodePcm(samples), level, sampleCount: samples.length });
      } else {
        post({ type: 'CAPTURE_LEVEL', level });
      }
    };
    const activeRequestId = requestId;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (requestId === activeRequestId) void stopCapture(true);
    }, { once: true });
    if (context.state !== 'running') throw new Error('Chrome audio context is suspended. Retry after clicking Start listening again.');
    post({ type: 'CAPTURE_STARTED', requestId });
    console.info('[capture] tab audio stream is active');
  } catch (error) {
    const failedRequestId = requestId;
    console.error('[capture] could not initialize tab audio stream:', error.message);
    await stopCapture(false);
    post({ type: 'CAPTURE_FAILED', requestId: failedRequestId, error: error.message || 'Could not open the captured Meet audio stream.' });
  }
}

chrome.runtime.onMessage.addListener(message => {
  if (message?.target !== 'offscreen') return;
  if (message.type === 'START_CAPTURE') void startCapture(message.streamId, message.requestId);
  else if (message.type === 'STOP_CAPTURE') void stopCapture(true);
  else if (message.type === 'SET_FORWARDING') forwardAudio = message.enabled === true;
});
