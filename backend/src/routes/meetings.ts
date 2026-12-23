import { Router } from "express";
import { EmailRequestError, parseRecipientList, sendSessionEmail } from "../providers/email.js";
import { listRecords, saveRecords } from "../store.js";

export function createMeetingsRouter() {
  const router = Router();

  router.get("/", async (_req, res, next) => {
    try {
      const records = await listRecords();
      res.json(records.filter(record => record.status !== "listening").map(({ transcript: _transcript, ...safe }) => safe));
    } catch (error) { next(error); }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const record = (await listRecords()).find(item => item.id === req.params.id);
      if (!record) return res.sendStatus(404);
      return res.json(record);
    } catch (error) { return next(error); }
  });

  router.post("/:id/email", async (req, res) => {
    try {
      const record = (await listRecords()).find(item => item.id === req.params.id);
      if (!record) return res.sendStatus(404);
      if (record.status === "listening") return res.status(400).json({ error: "Save the session before sending email." });
      const recipients = parseRecipientList(req.body?.to);
      await sendSessionEmail(record, recipients);
      return res.json({ status: "sent" });
    } catch (error) {
      if (error instanceof EmailRequestError) return res.status(error.status).json({ error: error.message });
      console.error("Email send failed.");
      return res.status(502).json({ error: "Could not send the email." });
    }
  });

  router.put("/:id", async (req, res, next) => {
    try {
      const records = await listRecords();
      const index = records.findIndex(record => record.id === req.params.id);
      if (index < 0) return res.sendStatus(404);
      const actionItems = req.body?.notes?.actionItems;
      const taskUpdates = req.body?.notes?.taskUpdates ?? records[index].notes.taskUpdates ?? [];
      if (!Array.isArray(actionItems) || actionItems.length > 100 || actionItems.some((item: any) =>
        typeof item.title !== "string" || !["suggested", "approved"].includes(item.status))) {
        return res.status(400).json({ error: "Invalid action items." });
      }
      if (!Array.isArray(taskUpdates) || taskUpdates.length > 100 || taskUpdates.some((item: any) =>
        typeof item.title !== "string" || !["progress", "blocker"].includes(item.kind) || !["suggested", "approved"].includes(item.status) ||
        (item.taskReference !== undefined && typeof item.taskReference !== "string"))) {
        return res.status(400).json({ error: "Invalid task update suggestions." });
      }
      records[index] = { ...records[index], notes: { ...records[index].notes, actionItems, taskUpdates } };
      await saveRecords(records);
      return res.json(records[index]);
    } catch (error) { return next(error); }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const before = await listRecords();
      const after = before.filter(record => record.id !== req.params.id);
      if (before.length === after.length) return res.sendStatus(404);
      await saveRecords(after);
      return res.sendStatus(204);
    } catch (error) { return next(error); }
  });

  router.delete("/", async (req, res, next) => {
    try {
      const folder = req.query.folder;
      if (folder !== undefined && folder !== "meeting-sessions" && folder !== "english-sessions") {
        return res.status(400).json({ error: "Unknown session folder." });
      }
      const records = await listRecords();
      await saveRecords(folder ? records.filter(record => record.folder !== folder) : []);
      return res.sendStatus(204);
    } catch (error) { return next(error); }
  });

  return router;
}
