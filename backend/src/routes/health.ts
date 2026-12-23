import { Router } from "express";

export function createHealthRouter() {
  const router = Router();
  router.get("/", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ status: "ok", service: "meet-notes-local" });
  });
  return router;
}
