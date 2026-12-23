import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { OpenAIRealtimeTranscriber, OpenAINotesGenerator } from "./providers/openai.js";
import { getSessionRelativePath, listRecords, saveRecords } from "./store.js";
import type { MeetingRecord, RealtimeTranscriptionModel, SessionFolder } from "./types.js";
import { verifyLocalAccessToken } from "./security/local-token.js";
const realtime = new OpenAIRealtimeTranscriber();
const notesGenerator = new OpenAINotesGenerator();
let active = false;

export function attachLive(server: Server) {
  const wss = new WebSocketServer({ server, path: "/live", maxPayload: 500_000 });
  wss.on("connection", browser => {
    console.log("[live] microphone client connected to local websocket");
    let session: Awaited<ReturnType<typeof realtime.connect>> | undefined;
    let record: MeetingRecord | undefined;
    let hasAudio = false; let stopping = false; let finalized = false;
    let commitsInFlight = 0, audioChunks = 0;
    let selectedFolder: SessionFolder = "meeting-sessions";
    let lastAnalyzedSegment = 0;
    let liveAnalysisPromise: Promise<void> | null = null;
    let liveAnalysisTimer: NodeJS.Timeout | undefined;
    const pendingItems = new Set<string>();
    let persistQueue = Promise.resolve();
    let stopTimer: NodeJS.Timeout | undefined;
    const send = (message: unknown) => { if (browser.readyState === WebSocket.OPEN) browser.send(JSON.stringify(message)); };
    send({ type: "diagnostic", stage: "auth", message: "connected; checking token" });
    const persist = () => {
      if (!record) return Promise.resolve();
      const snapshot = structuredClone(record);
      persistQueue = persistQueue.then(async () => {
        const records = await listRecords();
        await saveRecords([snapshot, ...records.filter(r => r.id !== snapshot.id)]);
      }).catch(error => { console.error("Could not persist meeting data:", error.message); });
      return persistQueue;
    };
    const runLiveTaskAnalysis = async () => {
      if (!record || selectedFolder !== "meeting-sessions" || stopping || finalized || liveAnalysisPromise) return;
      const freshSegments = record.transcript.slice(lastAnalyzedSegment);
      if (freshSegments.length < 2) return;
      lastAnalyzedSegment = record.transcript.length;
      liveAnalysisPromise = (async () => {
        try {
          const suggestions = await notesGenerator.generateLiveTaskUpdates(freshSegments, record!.notes.taskUpdates);
          let changed = false;
          for (const suggestion of suggestions) {
            const normalizedTitle = suggestion.title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
            const duplicate = record!.notes.taskUpdates.some(existing => existing.kind === suggestion.kind &&
              existing.title.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() === normalizedTitle);
            if (!duplicate) { record!.notes.taskUpdates.push(suggestion); changed = true; }
          }
          if (changed) {
            await persist();
            send({ type: "task_updates", updates: record!.notes.taskUpdates });
          }
        } catch (error: any) {
          console.warn("[live] task update extraction skipped:", error.message);
        }
      })().finally(() => { liveAnalysisPromise = null; });
      await liveAnalysisPromise;
    };
    const finish = async (force = false) => {
      // Transcript segments arrive throughout a live session. Only finalize
      // after the user sends stop (or the bounded forced-stop timeout fires).
      if (finalized || !record || (!force && (!stopping || commitsInFlight > 0 || pendingItems.size > 0))) return;
      finalized = true; if (stopTimer) clearTimeout(stopTimer); if (liveAnalysisTimer) clearInterval(liveAnalysisTimer);
      record.sessionEnd ||= new Date().toISOString();
      try {
        await persistQueue;
        if (liveAnalysisPromise) await liveAnalysisPromise;
        await persistQueue;
        if (record.folder === "english-sessions") {
          record.englishFeedback = record.transcript.length
            ? await notesGenerator.generateEnglishFeedback(record.transcript, record.practice?.mode || "improv", record.practice?.prompt)
            : { score: null, scoreType: record.practice?.mode === "reading" ? "word_accuracy" : "practice_estimate", scoreNote: "Not scored because there was not enough speech.", overview: "No clear speech was transcribed. Try again with a short response.", strengths: [], corrections: [], tips: [] };
        } else {
          record.notes = record.transcript.length
            ? await notesGenerator.generate(record.transcript, record.notes.taskUpdates)
            : { summary: "No speech was transcribed.", decisions: [], actionItems: [], taskUpdates: [] };
        }
        record.status = "ready"; await persist(); await persistQueue;
        const file = getSessionRelativePath(record);
        console.log(`[live] saved session data: ${file}`);
        send({ type: "saved", meetingId: record.id, file });
      } catch (error: any) {
        record.status = "interrupted"; persist();
        send({ type: "error", message: "Transcript saved, but note generation failed. You can retry later." });
        console.error("Could not generate meeting notes:", error.message);
      } finally { session?.close(); browser.close(1000, "Processing stopped"); active = false; }
    };
    browser.on("message", async raw => {
      let message: any;
      try { message = JSON.parse(raw.toString()); } catch { return send({ type: "error", message: "Invalid message." }); }
      if (!session) {
        if (!verifyLocalAccessToken(message.token) || message.type !== "start" || message.consent !== true) {
          console.log("[live] extension request rejected (token or consent check)");
          send({ type: "error", stage: "auth", message: "access denied; verify the local token and consent checkbox" }); return browser.close(1008, "Unauthorized");
        }
        const allowedModels: RealtimeTranscriptionModel[] = ["gpt-4o-mini-transcribe", "gpt-live-transcribe"];
        const selectedModel: RealtimeTranscriptionModel = allowedModels.includes(message.model) ? message.model : "gpt-live-transcribe";
        const allowedFolders: SessionFolder[] = ["english-sessions", "meeting-sessions"];
        const folderChoice: SessionFolder = allowedFolders.includes(message.folder) ? message.folder : "meeting-sessions";
        if (active) { send({ type: "error", stage: "auth", message: "another live session is already active" }); return browser.close(1013, "Busy"); }
        active = true;
        selectedFolder = folderChoice;
        console.log("[live] extension authenticated; starting transcription provider");
        send({ type: "diagnostic", stage: "auth", message: "accepted; connecting transcription provider" });
        const startedAt = new Date().toISOString();
        record = { id: randomUUID(), title: String(message.title || (folderChoice === "english-sessions" ? "English practice" : "Meeting notes")).slice(0, 120), createdAt: startedAt, dateStart: startedAt, sessionEnd: null, folder: folderChoice, transcriptionModel: selectedModel, practice: folderChoice === "english-sessions" ? { mode: message.practiceMode === "reading" ? "reading" : "improv", prompt: String(message.prompt || "").slice(0, 2000) } : undefined, transcript: [], notes: { summary: "", decisions: [], actionItems: [], taskUpdates: [] }, status: "listening" };
        await persist();
        if (folderChoice === "meeting-sessions") liveAnalysisTimer = setInterval(() => { void runLiveTaskAnalysis(); }, 30_000);
        try {
          session = await realtime.connect(event => {
            if (event.type === "ready") { console.log("[live] transcription provider connected"); send({ type: "ready" }); }
            if (event.type === "delta") send({ type: "delta", itemId: event.itemId, text: event.text });
            if (event.type === "committed") { commitsInFlight = Math.max(0, commitsInFlight - 1); if (event.itemId) pendingItems.add(event.itemId); void finish(); }
            if (event.type === "segment") {
              if (event.itemId) pendingItems.delete(event.itemId);
              if (event.text?.trim()) record!.transcript.push({ text: event.text.trim() });
              persist(); send({ type: "segment", itemId: event.itemId, text: event.text || "" }); void finish();
            }
            if (event.type === "error") { console.error("[live] provider error:", event.message || "unknown"); send({ type: "error", stage: "provider", message: event.message || "transcription provider error" }); }
          }, selectedModel);
        } catch (error: any) {
          active = false; record.status = "interrupted"; record.sessionEnd = new Date().toISOString(); persist();
          send({ type: "error", stage: "provider", message: "could not start; check API key, billing, and network" });
          console.error("Could not connect to realtime transcription:", error.message); browser.close(1011, "Transcriber unavailable");
        }
        return;
      }
      if (!stopping && record && message.type === "review_task_update" && selectedFolder === "meeting-sessions") {
        const update = record.notes.taskUpdates.find(item => item.id === message.id);
        if (!update || !["suggested", "approved"].includes(message.status)) return;
        if (typeof message.title === "string") update.title = message.title.trim().slice(0, 180) || update.title;
        if (typeof message.details === "string") update.details = message.details.trim().slice(0, 800);
        if (typeof message.taskReference === "string") update.taskReference = message.taskReference.trim().slice(0, 180) || undefined;
        update.status = message.status;
        await persist();
        send({ type: "task_updates", updates: record.notes.taskUpdates });
      }
      else if (!stopping && message.type === "audio" && typeof message.audio === "string" && message.audio.length <= 400_000) {
        hasAudio = true; audioChunks++; session.appendAudio(message.audio);
        if (audioChunks === 1 || audioChunks % 100 === 0) console.log(`[live] audio chunks received: ${audioChunks}`);
      }
      else if (!stopping && message.type === "commit" && hasAudio) { hasAudio = false; commitsInFlight++; session.commit(); }
      else if (message.type === "stop") {
        stopping = true; send({ type: "stopping" });
        if (hasAudio) { hasAudio = false; commitsInFlight++; session.commit(); }
        stopTimer = setTimeout(() => void finish(true), 15000);
        void finish();
      }
    });
    browser.on("close", () => {
      if (liveAnalysisTimer) clearInterval(liveAnalysisTimer);
      if (!finalized && record) { record.status = "interrupted"; record.sessionEnd ||= new Date().toISOString(); persist(); }
      session?.close(); if (!finalized) active = false;
    });
  });
}
