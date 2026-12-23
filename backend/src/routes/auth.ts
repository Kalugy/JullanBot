import { Router } from "express";
import { verifyLocalAccessToken } from "../security/local-token.js";

export function createAuthRouter() {
  const router = Router();
  router.post("/local-auth/verify", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!verifyLocalAccessToken(req.body?.token)) {
      return res.status(401).json({ status: "invalid" });
    }
    return res.json({ status: "valid" });
  });
  return router;
}
