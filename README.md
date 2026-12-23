# Meet Notes MVP

A local, consent-first microphone transcription app. Open the local page, allow microphone access, and click **Start microphone**. It works during a meeting or outside one; it does not join Google Meet or capture Meet/browser audio. It transcribes only what the selected microphone hears. With headphones, remote participants' voices generally will not be picked up.

## Requirements and setup

- Node.js 20 or later and npm.
- Chrome or another browser that supports `getUserMedia` on localhost.
- An OpenAI API key with API billing enabled. API usage is separate from a ChatGPT subscription.
- A Resend API key if you want to email saved meeting notes or English feedback.

Copy `.env.example` to `.env`, set `OPENAI_API_KEY`, and generate a key for encrypted local data:

```powershell
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Put the generated value in `DATA_ENCRYPTION_KEY`. Set `LOCAL_ACCESS_TOKEN` to a value of at least five characters for local testing. The short token is temporary; restore a strong generated token before broader use. To send notes emails, create a key at https://resend.com/api-keys, put it in `RESEND_API_KEY`, and set `EMAIL_FROM` to a sender Resend allows for that account. Resend’s test sender (`beth.t@example.com`) can deliver only to the Resend account email until a domain is verified. Keep `.env` private. Losing the encryption key means saved notes cannot be decrypted.

Install dependencies and start both the Node.js API and React UI:

```powershell
npm install
npm run dev
```

Open http://127.0.0.1:5173. The React frontend proxies API and WebSocket traffic to the backend at http://127.0.0.1:3000. Use `/meeting` for meeting notes, `/english` for practice sessions, and `/account` for the local token, transcription model, theme, and font size. Save the `LOCAL_ACCESS_TOKEN` from `.env` in Account and use **Verify connection** to check the backend and token. Confirm recording permission once in Account before clicking **Start microphone**. Click **Stop and save** when finished; each workflow lists only its own sessions.

Choose the live transcription model before starting: **GPT Live Transcribe** is the recommended default; **GPT-4o Mini Transcribe** is the lower-cost legacy choice. OpenAI marks the mini model deprecated and lists a shutdown date of February 26, 2027, so it may stop working after that date. The model used is saved with each session.

Meeting sessions and English practice sessions are separate routes and save to `data/meeting-sessions/` and `data/english-sessions/`, respectively. On startup, existing sessions in the old `data/sessions/` folder and records without a folder setting are migrated to `data/meeting-sessions/`. Open a saved session and click **Export JSON** to download its transcript and notes for use with another service. After a meeting review is saved, or when an English session is already stored, the review page can optionally email the notes. Enter one or more recipient addresses, separated by commas, semicolons, or spaces, then click **Send email**. Meeting emails include the summary, decisions, and proposed action items. English emails include the practice prompt, score, and feedback. The full transcript is not included.

Meeting sessions get a short summary, decisions, proposed action items, and transcript-supported progress/blocker updates. During live meetings, the app checks completed transcript segments for progress/blocker suggestions about every 30 seconds; these remain provisional and can be edited or approved in the live page. The final notes reconcile live suggestions with the full transcript. Nothing is sent to Jira. English practice sessions show a short passage to read aloud or a question to answer spontaneously, then give transcript-based feedback, example corrections, strengths, and practice tips. Reading sessions show a reference-word match percentage calculated from the transcript using word alignment. Improv sessions show a clearly labeled AI practice estimate based on grammar, clarity, vocabulary, and relevance. Neither score measures pronunciation, and transcription mistakes can affect reading scores.

## How audio capture works

The web page uses the browser's standard `getUserMedia({ audio: true })` API after the user clicks Start. It does not need the Chrome extension, `activeTab`, `tabCapture`, a Meet bot, or Google Meet microphone access. The app captures the selected microphone input, sends short PCM chunks to the local Node.js WebSocket server, and streams them to the configured transcription provider. A zero-gain audio path prevents the microphone from being played back through the speakers.

If you want other meeting participants transcribed, use speakers so their voices reach your microphone, or choose a microphone that can hear the room. This is acoustic pickup, so quality and speaker attribution are not guaranteed. With headphones, this app will generally capture your voice but not the remote participants. Tell attendees that audio will be transcribed and get permission before starting.

## Backend structure and request logs

- `backend/src/server.ts` loads the root `.env`, attaches the live WebSocket endpoint, and starts the loopback HTTP server.
- `backend/src/routes/`, `middleware/`, and `security/` contain the HTTP and local authorization layers.
- `backend/src/providers/` contains replaceable transcription and notes adapters; `backend/src/store.ts` owns session persistence under the root `data/` directory.
- `frontend/src/app/` contains route and preference providers; `pages/` contains the separate route screens; `components/` contains reusable recording and session UI; `lib/` contains prompt helpers. Tailwind styles live in `styles.css`. Vite serves the React Router DOM app during development and builds it to `frontend/dist/` for production.
- `extension/` contains the optional Chrome extension source.
- The root npm workspace scripts coordinate the backend and frontend: `npm run dev`, `npm run build`, and `npm start` (after building).

Morgan logs HTTP method, path, status, and response time without query strings, request bodies, headers, tokens, or audio. Live WebSocket state and audio chunk counts are logged separately by the transcription service.

## Privacy and controls

- Microphone access starts only after the user clicks **Start microphone** and grants browser permission. **Stop and save** stops the tracks before finalizing transcript and notes.
- Recording permission is confirmed once in Account and stored in this browser. This local page cannot notify meeting participants for you.
- Live microphone audio is sent to the configured transcription provider. The provider's data handling and retention terms apply; check them before using sensitive conversations.
- Meeting note generation and English feedback use the configured `NOTES_MODEL`. Meeting sessions can make additional model requests for live task/blocker suggestions, so usage can be higher than transcription alone.
- Audio is not saved to disk by this app. Each session has a timestamped, readable JSON file in its selected folder containing `dateStart`, `sessionEnd`, `folder`, `transcript`, and `notes`. Session files are plaintext so they can be inspected and shared with other services. The app's internal index remains AES-256-GCM encrypted in `data/meetings.enc`; the encryption key remains local in `.env`.
- **Delete meeting data** and **Delete all** remove saved records from the app's store. They cannot delete audio already sent to the transcription provider.
- This is a single-user local MVP without login, cloud backup, or a formal retention scheduler. The local server binds only to `127.0.0.1`.
- The browser stores the local access token and display preferences in localStorage. Anyone with access to this browser profile can inspect or use that token. The OpenAI API key and Resend API key stay server-side in the root `.env` file. Email sending is optional and happens only after **Send email** is clicked.

