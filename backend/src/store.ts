import { randomBytes, randomUUID, createCipheriv, createDecipheriv } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MeetingRecord, SessionFolder } from "./types.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dataDirectory = path.join(projectRoot, "data");
const indexFile = path.join(dataDirectory, "meetings.enc");
const legacySessionsDirectory = path.join(dataDirectory, "sessions");
const sessionDirectories: Record<SessionFolder, string> = {
  "english-sessions": path.join(dataDirectory, "english-sessions"),
  "meeting-sessions": path.join(dataDirectory, "meeting-sessions"),
};
const keyHex = process.env.DATA_ENCRYPTION_KEY || "";
if (!/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error("DATA_ENCRYPTION_KEY must be exactly 32 bytes encoded as 64 hex characters.");
const key = Buffer.from(keyHex, "hex");
let writeQueue = Promise.resolve();
let initialization: Promise<void> | undefined;

function encrypt(value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), body: body.toString("base64") };
}

function decrypt<T>(raw: string): T {
  const data = JSON.parse(raw);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(data.iv, "base64"));
  decipher.setAuthTag(Buffer.from(data.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data.body, "base64")), decipher.final()]).toString("utf8")) as T;
}

async function readIndex(): Promise<MeetingRecord[]> {
  try { return decrypt<MeetingRecord[]>(await readFile(indexFile, "utf8")); }
  catch (error: any) { if (error.code === "ENOENT") return []; throw error; }
}

export function getSessionFileName(record: MeetingRecord) {
  const rawDate = record.dateStart || record.createdAt;
  const parsed = new Date(rawDate);
  const timestamp = Number.isNaN(parsed.getTime()) ? "unknown-date" : parsed.toISOString().replace(/[:.]/g, "-");
  const safeId = record.id.replace(/[^a-z0-9-]/gi, "");
  return `${timestamp}_${safeId || "session"}.json`;
}

function getFolder(record: MeetingRecord): SessionFolder {
  return record.folder === "english-sessions" ? "english-sessions" : "meeting-sessions";
}

function normalizeRecord(record: MeetingRecord): MeetingRecord {
  return {
    ...record,
    folder: getFolder(record),
    notes: { ...record.notes, taskUpdates: Array.isArray(record.notes?.taskUpdates) ? record.notes.taskUpdates : [] },
  };
}

export function getSessionRelativePath(record: MeetingRecord) {
  return path.posix.join("data", getFolder(record), getSessionFileName(record));
}

async function atomicWrite(filePath: string, contents: string) {
  const tempPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, contents, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
}

async function writeSessionFile(record: MeetingRecord, fileName: string) {
  const dateStart = record.dateStart || record.createdAt;
  const sessionEnd = record.sessionEnd || null;
  const session = {
    version: 1,
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    dateStart,
    sessionEnd,
    folder: getFolder(record),
    transcriptionModel: record.transcriptionModel,
    practice: record.practice,
    englishFeedback: record.englishFeedback,
    transcript: record.transcript,
    notes: record.notes,
    status: record.status || "ready",
  };
  await atomicWrite(path.join(sessionDirectories[getFolder(record)], fileName), `${JSON.stringify(session, null, 2)}\n`);
}

async function initializeStore() {
  await Promise.all(Object.values(sessionDirectories).map(directory => mkdir(directory, { recursive: true, mode: 0o700 })));
  const storedRecords = await readIndex();
  const records = storedRecords.map(normalizeRecord);

  // Rewrite legacy snapshots from the encrypted index into their new folder.
  // Older records without a folder are assigned to meeting-sessions.
  for (const record of records) await writeSessionFile(record, getSessionFileName(record));
  if (JSON.stringify(storedRecords) !== JSON.stringify(records)) {
    await atomicWrite(indexFile, JSON.stringify(encrypt(records)));
  }

  // Migrate any remaining JSON files from the old data/sessions directory.
  // Keep unindexed files too, and avoid overwriting a newer snapshot on name collision.
  const indexedSnapshotNames = new Set(records.map(getSessionFileName));
  let legacyNames: string[] = [];
  try { legacyNames = await readdir(legacySessionsDirectory); }
  catch (error: any) { if (error.code !== "ENOENT") throw error; }
  for (const name of legacyNames.filter(file => file.toLowerCase().endsWith(".json"))) {
    const source = path.join(legacySessionsDirectory, name);
    if (indexedSnapshotNames.has(name)) {
      await unlink(source);
      continue;
    }
    const targetDirectory = sessionDirectories["meeting-sessions"];
    let targetName = name;
    try {
      await readFile(path.join(targetDirectory, targetName));
      const stem = name.slice(0, -5);
      targetName = `${stem}_migrated-${randomUUID()}.json`;
    } catch (error: any) { if (error.code !== "ENOENT") throw error; }
    await rename(source, path.join(targetDirectory, targetName));
  }
}

function ensureInitialized() {
  if (!initialization) {
    initialization = initializeStore().catch(error => {
      initialization = undefined;
      throw error;
    });
  }
  return initialization;
}

async function writeSnapshot(records: MeetingRecord[]) {
  await Promise.all(Object.values(sessionDirectories).map(directory => mkdir(directory, { recursive: true, mode: 0o700 })));
  const previousRecords = await readIndex();
  const previousById = new Map(previousRecords.map(record => [record.id, normalizeRecord(record)]));
  const normalizedRecords = records.map(normalizeRecord);

  for (const record of normalizedRecords) {
    const name = getSessionFileName(record);
    const previous = previousById.get(record.id);
    if (!previous || JSON.stringify(previous) !== JSON.stringify(record)) {
      await writeSessionFile(record, name);
    }
  }

  await atomicWrite(indexFile, JSON.stringify(encrypt(normalizedRecords)));

  // Remove only snapshots belonging to records that were deleted or moved.
  const currentById = new Map(normalizedRecords.map(record => [record.id, record]));
  for (const previous of previousById.values()) {
    const current = currentById.get(previous.id);
    const sameLocation = current && getFolder(current) === getFolder(previous) && getSessionFileName(current) === getSessionFileName(previous);
    if (!sameLocation) await unlink(path.join(sessionDirectories[getFolder(previous)], getSessionFileName(previous))).catch((error: any) => { if (error.code !== "ENOENT") throw error; });
  }
}

export async function listRecords(): Promise<MeetingRecord[]> {
  await ensureInitialized();
  return readIndex();
}

export function saveRecords(records: MeetingRecord[]) {
  const snapshot = structuredClone(records).map(normalizeRecord);
  const write = writeQueue.then(async () => { await ensureInitialized(); await writeSnapshot(snapshot); });
  writeQueue = write.catch(() => {});
  return write;
}
