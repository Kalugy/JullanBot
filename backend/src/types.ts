export type TranscriptSegment = { text: string; speaker?: string; start?: number; end?: number };
export type MeetingNotes = {
  summary: string;
  decisions: string[];
  actionItems: { id: string; title: string; owner?: string; dueDate?: string; status: "suggested" | "approved"; notes?: string }[];
  taskUpdates: MeetingTaskUpdate[];
};
export type MeetingTaskUpdate = {
  id: string; kind: "progress" | "blocker"; title: string; details: string; taskReference?: string; evidence?: string;
  status: "suggested" | "approved";
};
export type EnglishPracticeMode = "reading" | "improv";
export type EnglishFeedback = {
  score: number | null;
  scoreType: "word_accuracy" | "practice_estimate";
  scoreNote: string;
  overview: string;
  strengths: string[];
  corrections: { original: string; improved: string; explanation: string }[];
  tips: string[];
};
export type MeetingRecord = {
  id: string; title: string; createdAt: string; dateStart?: string; sessionEnd?: string | null;
  folder?: SessionFolder;
  transcriptionModel?: string;
  practice?: { mode: EnglishPracticeMode; prompt: string };
  englishFeedback?: EnglishFeedback;
  transcript: TranscriptSegment[]; notes: MeetingNotes; status?: "listening" | "interrupted" | "ready";
};
export type SessionFolder = "english-sessions" | "meeting-sessions";
export interface NotesGenerator {
  generate(transcript: TranscriptSegment[], existingUpdates?: MeetingTaskUpdate[], signal?: AbortSignal): Promise<MeetingNotes>;
  generateLiveTaskUpdates(transcript: TranscriptSegment[], existingUpdates: MeetingTaskUpdate[], signal?: AbortSignal): Promise<MeetingTaskUpdate[]>;
  generateEnglishFeedback(transcript: TranscriptSegment[], mode: EnglishPracticeMode, prompt?: string, signal?: AbortSignal): Promise<EnglishFeedback>;
}
export interface RealtimeTranscriber {
  connect(onEvent: (event: { type: "ready" | "delta" | "committed" | "segment" | "error"; text?: string; itemId?: string; message?: string }) => void, model?: RealtimeTranscriptionModel): Promise<{ appendAudio(base64Pcm16: string): void; commit(): void; close(): void }>;
}
export type RealtimeTranscriptionModel = "gpt-4o-mini-transcribe" | "gpt-live-transcribe";
