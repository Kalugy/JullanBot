import { Resend } from "resend";
import type { MeetingRecord } from "../types.js";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class EmailRequestError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function parseRecipientList(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value.filter(item => typeof item === "string").join(",")
    : typeof value === "string" ? value : "";
  const recipients = [...new Set(raw.split(/[\s,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean))];
  if (!recipients.length || recipients.length > 50 || recipients.some(email => email.length > 254 || !EMAIL_PATTERN.test(email))) {
    throw new EmailRequestError(400, "Enter one or more valid email addresses.");
  }
  return recipients;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, character => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] as string
  ));
}

function textList(items: string[], empty: string) {
  return items.length ? items.map(item => `- ${item}`).join("\n") : empty;
}

function htmlList(items: string[], empty: string) {
  if (!items.length) return `<p>${escapeHtml(empty)}</p>`;
  return `<ul>${items.map(item => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
}

function actionLine(item: { title: string; owner?: string; dueDate?: string; status: string }) {
  const details = [item.owner, item.dueDate, item.status].filter(Boolean).join(" · ");
  return details ? `${item.title} (${details})` : item.title;
}

export function buildSessionEmail(record: MeetingRecord) {
  const date = new Date(record.createdAt).toLocaleString();
  if (record.folder === "english-sessions") {
    const feedback = record.englishFeedback;
    const score = feedback?.score !== null && feedback?.score !== undefined && Number.isFinite(Number(feedback.score))
      ? `${Math.max(1, Math.min(100, Math.round(Number(feedback.score))))}/100`
      : "Not recorded";
    const prompt = record.practice?.prompt || "No prompt was saved.";
    const overview = feedback?.overview || "Feedback is not available for this session.";
    const strengths = feedback?.strengths || [];
    const corrections = (feedback?.corrections || []).map(item =>
      `You said: ${item.original}. More natural: ${item.improved}. ${item.explanation}`.trim());
    const tips = feedback?.tips || [];
    const subject = `English practice: ${record.title}`;
    const text = [
      record.title,
      date,
      "",
      "Practice prompt",
      prompt,
      "",
      `Score: ${score}`,
      feedback?.scoreNote || "",
      "",
      "Overview",
      overview,
      "",
      "What went well",
      textList(strengths, "No specific strengths identified."),
      "",
      "Suggested improvements",
      textList(corrections, "No clear corrections identified."),
      "",
      "Practice tips",
      textList(tips, "No extra tips for this session."),
    ].filter((line, index, lines) => line !== "" || lines[index - 1] !== "").join("\n");
    const html = `
      <h1>${escapeHtml(record.title)}</h1>
      <p>${escapeHtml(date)}</p>
      <h2>Practice prompt</h2>
      <p>${escapeHtml(prompt)}</p>
      <h2>Score</h2>
      <p>${escapeHtml(score)}</p>
      ${feedback?.scoreNote ? `<p>${escapeHtml(feedback.scoreNote)}</p>` : ""}
      <h2>Overview</h2>
      <p>${escapeHtml(overview)}</p>
      <h2>What went well</h2>
      ${htmlList(strengths, "No specific strengths identified.")}
      <h2>Suggested improvements</h2>
      ${htmlList(corrections, "No clear corrections identified.")}
      <h2>Practice tips</h2>
      ${htmlList(tips, "No extra tips for this session.")}
    `;
    return { subject, text, html };
  }

  const summary = record.notes?.summary || "No summary was generated.";
  const decisions = record.notes?.decisions || [];
  const actionItems = (record.notes?.actionItems || []).map(actionLine);
  const subject = `Meeting notes: ${record.title}`;
  const text = [
    record.title,
    date,
    "",
    "Short summary",
    summary,
    "",
    "Decisions",
    textList(decisions, "None identified."),
    "",
    "Proposed action items",
    textList(actionItems, "No action items identified."),
  ].join("\n");
  const html = `
    <h1>${escapeHtml(record.title)}</h1>
    <p>${escapeHtml(date)}</p>
    <h2>Short summary</h2>
    <p>${escapeHtml(summary)}</p>
    <h2>Decisions</h2>
    ${htmlList(decisions, "None identified.")}
    <h2>Proposed action items</h2>
    ${htmlList(actionItems, "No action items identified.")}
  `;
  return { subject, text, html };
}

export async function sendSessionEmail(record: MeetingRecord, recipients: string[]) {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) throw new EmailRequestError(503, "Email sending is not configured.");

  const resend = new Resend(apiKey);
  const message = buildSessionEmail(record);
  const { data, error } = await resend.emails.send({
    from,
    to: recipients,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
  if (error || !data?.id) throw new EmailRequestError(502, "Could not send the email.");
  return data.id;
}
