import OpenAI from "openai";
import WebSocket from "ws";
import { randomUUID } from "node:crypto";
import type { EnglishFeedback, EnglishPracticeMode, MeetingNotes, MeetingTaskUpdate, NotesGenerator, RealtimeTranscriber, RealtimeTranscriptionModel, TranscriptSegment } from "../types.js";

function readingWordAccuracy(reference: string, spoken: string) {
  const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  const expected = words(reference);
  const actual = words(spoken);
  if (!expected.length) return 1;
  let previous = Array.from({ length: actual.length + 1 }, (_, index) => index);
  for (let row = 1; row <= expected.length; row++) {
    const current = [row];
    for (let column = 1; column <= actual.length; column++) {
      current[column] = Math.min(
        previous[column] + 1,
        current[column - 1] + 1,
        previous[column - 1] + (expected[row - 1] === actual[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  const errors = previous[actual.length];
  return Math.max(1, Math.min(100, Math.round((1 - errors / expected.length) * 100)));
}

export class OpenAINotesGenerator implements NotesGenerator {
  private client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  private async generateJson(system: string, user: string, signal?: AbortSignal): Promise<any> {
    const response = await this.client.chat.completions.create({
      model: process.env.NOTES_MODEL || "gpt-6-luna",
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }]
    }, { signal });
    const raw = response.choices[0]?.message.content;
    if (!raw) throw new Error("The notes provider returned no result.");
    return JSON.parse(raw);
  }

  async generate(transcript: TranscriptSegment[], existingUpdates: MeetingTaskUpdate[] = [], signal?: AbortSignal): Promise<MeetingNotes> {
    const transcriptText = transcript.map(s => `${s.speaker ? `[${s.speaker}] ` : ""}${s.text}`).join("\n");
    const parsed = await this.generateJson(
      "Create concise and accurate meeting notes from the transcript. Summary must be at most two short sentences. Never invent decisions, owners, dates, work items, or blockers. Separate proposed next actions from updates to existing work. Return JSON only: summary (string), decisions (string[]), actionItems (array with title, owner?, dueDate?, notes?), taskUpdates (array with kind progress|blocker, title, taskReference?, details, evidence). taskReference is an exact issue key or task name only if explicitly said. Include only explicit transcript evidence. Reconcile existing live suggestions: reuse their exact title and meaning when already covered, do not duplicate them, and keep relevant suggestions even if phrased differently in the transcript.",
      `TRANSCRIPT:\n${transcriptText}\n\nEXISTING LIVE SUGGESTIONS:\n${JSON.stringify(existingUpdates)}`,
      signal
    );
    const finalUpdates: MeetingTaskUpdate[] = [];
    const key = (kind: string, title: string) => `${kind}:${title.trim().toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`;
    const existingByKey = new Map(existingUpdates.map(item => [key(item.kind, item.title), item]));
    for (const item of Array.isArray(parsed.taskUpdates) ? parsed.taskUpdates : []) {
      const kind = item.kind === "blocker" ? "blocker" : "progress";
      const title = String(item.title || "").trim();
      if (!title) continue;
      const prior = existingByKey.get(key(kind, title));
      finalUpdates.push({
        id: prior?.id || randomUUID(), kind, title,
        details: String(item.details || prior?.details || "").trim(),
        taskReference: item.taskReference ? String(item.taskReference).trim().slice(0, 180) : prior?.taskReference,
        evidence: item.evidence ? String(item.evidence).trim() : prior?.evidence,
        status: prior?.status || "suggested",
      });
    }
    for (const prior of existingUpdates) if (!finalUpdates.some(item => item.id === prior.id)) finalUpdates.push(prior);

    return {
      summary: String(parsed.summary || ""),
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions.map(String) : [],
      actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.map((item: any, i: number) => ({
        id: randomUUID(), title: String(item.title || ""), owner: item.owner ? String(item.owner) : undefined,
        dueDate: item.dueDate ? String(item.dueDate) : undefined, status: "suggested" as const,
        notes: item.notes ? String(item.notes) : undefined
      })).filter((item: any) => item.title) : [],
      taskUpdates: finalUpdates,
    };
  }

  async generateLiveTaskUpdates(transcript: TranscriptSegment[], existingUpdates: MeetingTaskUpdate[], signal?: AbortSignal): Promise<MeetingTaskUpdate[]> {
    const parsed = await this.generateJson(
      "Extract only explicit updates about existing work from this recent meeting transcript. Return JSON only with taskUpdates array of objects: kind (progress or blocker), title (short), taskReference (exact issue key or task name only if said), details, evidence (a brief verbatim quote). Do not invent tasks, owners, deadlines, status changes, or issues. Ignore generic discussion, questions, and proposed new action items. Compare existing suggestions and return only genuinely new or materially changed updates.",
      `RECENT TRANSCRIPT:\n${transcript.map(s => s.text).join("\n")}\n\nEXISTING SUGGESTIONS:\n${JSON.stringify(existingUpdates)}`,
      signal
    );
    return (Array.isArray(parsed.taskUpdates) ? parsed.taskUpdates : []).map((item: any) => ({
      id: randomUUID(), kind: item.kind === "blocker" ? "blocker" : "progress",
      title: String(item.title || "").trim().slice(0, 180),
      taskReference: item.taskReference ? String(item.taskReference).trim().slice(0, 180) : undefined,
      details: String(item.details || "").trim().slice(0, 800),
      evidence: String(item.evidence || "").trim().slice(0, 300), status: "suggested" as const,
    })).filter((item: MeetingTaskUpdate) => item.title && item.details);
  }

  async generateEnglishFeedback(transcript: TranscriptSegment[], mode: EnglishPracticeMode, prompt = "", signal?: AbortSignal): Promise<EnglishFeedback> {
    const transcriptText = transcript.map(s => s.text).join("\n");
    const parsed = await this.generateJson(
      `Give supportive, practical English learning feedback based only on the transcript. Do not score pronunciation or accent. Treat possible speech-recognition mistakes cautiously: do not claim an error if the sentence may simply be mis-transcribed. ${mode === "improv" ? "Also assign an integer score from 1 to 100 for grammar, clarity, vocabulary, and relevance to the question. This is a rough practice estimate, not a standardized exam score. Return score and scoreNote explaining it." : "Do not provide a score; the application calculates reading word match against the passage."} Return JSON only: overview (short paragraph), strengths (up to 3 specific items), corrections (up to 6 objects with original, improved, explanation), tips (up to 3 concrete practice tips)${mode === "improv" ? ", score (integer), scoreNote (short explanation)" : ""}. If no clear correction exists, return an empty corrections array.`,
      `PRACTICE MODE: ${mode}\nPRACTICE PROMPT: ${prompt}\n\nTRANSCRIPT:\n${transcriptText}`,
      signal
    );
    const score = mode === "reading" ? readingWordAccuracy(prompt, transcriptText) : Math.max(1, Math.min(100, Math.round(Number(parsed.score) || 1)));
    return {
      score,
      scoreType: mode === "reading" ? "word_accuracy" : "practice_estimate",
      scoreNote: mode === "reading"
        ? `${score}% of reference words matched in the transcript. Speech recognition can mishear words; this does not measure pronunciation.`
        : String(parsed.scoreNote || "A rough estimate based on grammar, clarity, vocabulary, and relevance; it is not a standardized exam score."),
      overview: String(parsed.overview || "Keep practicing; there was not enough clear speech to give detailed feedback."),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.map(String).slice(0, 3) : [],
      corrections: Array.isArray(parsed.corrections) ? parsed.corrections.map((item: any) => ({
        original: String(item.original || ""), improved: String(item.improved || ""), explanation: String(item.explanation || ""),
      })).filter((item: any) => item.original && item.improved).slice(0, 6) : [],
      tips: Array.isArray(parsed.tips) ? parsed.tips.map(String).slice(0, 3) : [],
    };
  }
}

export class OpenAIRealtimeTranscriber implements RealtimeTranscriber {
  async connect(onEvent: (event: { type: "ready" | "delta" | "committed" | "segment" | "error"; text?: string; itemId?: string; message?: string }) => void, model: RealtimeTranscriptionModel = "gpt-live-transcribe") {
    const socket = new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription", {
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }
    });
    const ready = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out connecting to live transcription.")), 20000);
      socket.on("message", raw => {
        let event: any;
        try { event = JSON.parse(raw.toString()); } catch { return; }
        if (event.type === "session.created") {
          socket.send(JSON.stringify({ type: "session.update", session: {
            type: "transcription", audio: { input: {
              format: { type: "audio/pcm", rate: 24000 },
              transcription: { model, ...(model === "gpt-live-transcribe" ? { delay: "low" } : {}) },
              turn_detection: null
            } }
          } }));
        } else if (event.type === "session.updated") {
          clearTimeout(timeout); onEvent({ type: "ready" }); resolve();
        } else if (event.type === "conversation.item.input_audio_transcription.delta") {
          onEvent({ type: "delta", text: String(event.delta || ""), itemId: event.item_id });
        } else if (event.type === "input_audio_buffer.committed") {
          onEvent({ type: "committed", itemId: event.item_id });
        } else if (event.type === "conversation.item.input_audio_transcription.completed") {
          onEvent({ type: "segment", text: String(event.transcript || ""), itemId: event.item_id });
        } else if (event.type === "error") {
          const message = String(event.error?.message || "Live transcription provider error.");
          clearTimeout(timeout); onEvent({ type: "error", message }); reject(new Error(message));
        }
      });
      socket.once("error", error => { clearTimeout(timeout); reject(error); });
      socket.once("close", () => { clearTimeout(timeout); });
    });
    await ready;
    return {
      appendAudio: (audio: string) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio })); },
      commit: () => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "input_audio_buffer.commit" })); },
      close: () => { if (socket.readyState === WebSocket.OPEN) socket.close(1000, "Stopped by user"); }
    };
  }
}
