import { timingSafeEqual } from "node:crypto";

const localAccessToken = process.env.LOCAL_ACCESS_TOKEN || "";

// TODO(testing): restore a strong generated-token requirement before using this beyond local MVP testing.
if (localAccessToken.length < 5) {
  throw new Error("LOCAL_ACCESS_TOKEN must be at least 5 characters for local testing.");
}

export function verifyLocalAccessToken(candidate: unknown): boolean {
  if (typeof candidate !== "string") return false;
  const expectedBytes = Buffer.from(localAccessToken);
  const candidateBytes = Buffer.from(candidate);
  return expectedBytes.length === candidateBytes.length && timingSafeEqual(expectedBytes, candidateBytes);
}
