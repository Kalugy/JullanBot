import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendSource = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(backendSource, "../..");
dotenv.config({ path: path.join(projectRoot, ".env") });
