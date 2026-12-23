let actionInvokedTabId;
let offscreenSetup;
const offscreenUrl = chrome.runtime.getURL('offscreen.html');

async function ensureOffscreenDocument() {
  if (!offscreenSetup) {
    offscreenSetup = (async () => {
      let alreadyOpen;
      if (typeof chrome.runtime.getContexts === 'function') {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offscreenUrl] });
        alreadyOpen = contexts.length > 0;
      } else {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        alreadyOpen = clients.some(client => client.url === offscreenUrl);
      }
      if (!alreadyOpen) {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
          justification: 'Capture the Meet tab audio after the user confirms consent and starts listening.'
        });
      }
    })().catch(error => {
      offscreenSetup = null;
      throw error;
    });
  }
  return offscreenSetup;
}

chrome.action.onClicked.addListener(tab => {
  if (typeof tab.id !== 'number') return;
  // Record the exact tab invoked from the action click. Side panels remain open
  // while switching tabs, so they must never infer their target from focus later.
  actionInvokedTabId = tab.id;
  void chrome.storage.session.set({ meetNotesCaptureTabId: tab.id });
  chrome.sidePanel.open({ tabId: tab.id }).catch(error => {
    console.error('[extension] Could not open listener panel:', error.message);
  });
  void ensureOffscreenDocument().then(() => {
    chrome.runtime.sendMessage({ type: 'OFFSCREEN_READY', tabId: tab.id }).catch(() => {});
  }).catch(error => console.error('[extension] Could not prepare audio capture:', error.message));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'GET_CAPTURE_CONTEXT') {
    void (async () => {
      try {
        await ensureOffscreenDocument();
      } catch (error) {
        return { ok: false, error: `Offscreen audio setup failed: ${error.message}` };
      }
      return { ok: true };
    })().then(sendResponse).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === 'START_TAB_CAPTURE') {
    if (sender.url !== chrome.runtime.getURL('panel.html')) {
      sendResponse({ ok: false, error: 'Capture requests must come from the Meet Notes panel.' });
      return;
    }
    if (message.consent !== true || typeof message.tabId !== 'number' || typeof message.requestId !== 'string') {
      sendResponse({ ok: false, error: 'Confirm consent and reopen Meet Notes from the active Meet tab.' });
      return;
    }

    // Call this directly in the click-triggered message turn, before awaiting
    // storage or offscreen setup, so Chrome can apply the invocation grant.
    console.info('[capture] requesting a tab stream ID for the invoked Meet tab');
    chrome.tabCapture.getMediaStreamId({ targetTabId: message.tabId }).then(streamId => {
      console.info('[capture] Chrome granted a stream ID; handing capture to offscreen document');
      chrome.runtime.sendMessage({
        target: 'offscreen', type: 'START_CAPTURE', streamId, requestId: message.requestId
      }).catch(error => {
        console.error('[capture] Could not deliver stream ID to offscreen document:', error.message);
        chrome.runtime.sendMessage({ type: 'CAPTURE_FAILED', requestId: message.requestId, error: error.message }).catch(() => {});
      });
      sendResponse({ ok: true });
    }).catch(error => {
      console.error('[capture] Chrome denied tab stream request:', error.message);
      sendResponse({ ok: false, error: error.message || 'Chrome denied tab capture.' });
    });
    return true;
  }

  if (message?.type === 'STOP_TAB_CAPTURE') {
    chrome.runtime.sendMessage({ target: 'offscreen', type: 'STOP_CAPTURE' }).catch(() => {});
    sendResponse({ ok: true });
    return;
  }

  if (message?.type === 'FORWARD_CAPTURE_AUDIO') {
    chrome.runtime.sendMessage({ target: 'offscreen', type: 'SET_FORWARDING', enabled: message.enabled === true }).catch(() => {});
    sendResponse({ ok: true });
  }
});
