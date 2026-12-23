import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error("Request failed:", error instanceof Error ? error.message : "unknown error");
  return res.status(500).json({ error: "Processing failed. Check the server log for details." });
};
