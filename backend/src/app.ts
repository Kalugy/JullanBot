import express from "express";
import morgan from "morgan";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAuthRouter } from "./routes/auth.js";
import { createHealthRouter } from "./routes/health.js";
import { createMeetingsRouter } from "./routes/meetings.js";
import { errorHandler } from "./middleware/error-handler.js";

export function createApp() {
  const app = express();
  const here = path.dirname(fileURLToPath(import.meta.url));

  app.disable("x-powered-by");
  // Log path only (not query strings, bodies, or headers that may contain secrets).
  morgan.token("path", req => (req.url || "/").split("?")[0]);
  app.use(morgan(":method :path :status :response-time ms"));
  app.use(express.json({ limit: "100kb" }));

  app.use("/health", createHealthRouter());
  app.use("/api", createAuthRouter());
  app.use("/api/meetings", createMeetingsRouter());

  const frontendBuild = path.resolve(here, "../../frontend/dist");
  app.use(express.static(frontendBuild));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/") || req.path.startsWith("/health")) return next();
    return res.sendFile(path.join(frontendBuild, "index.html"), error => { if (error) next(error); });
  });
  app.use(errorHandler);
  return app;
}
