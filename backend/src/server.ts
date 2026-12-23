import "./env.js";
import { createServer } from "node:http";
import { createApp } from "./app.js";
import { attachLive } from "./live.js";

if (!process.env.OPENAI_API_KEY) {
  throw new Error("Set OPENAI_API_KEY in .env before starting the server.");
}

const port = Number(process.env.PORT || 3000);
const app = createApp();
const server = createServer(app);

attachLive(server);
server.listen(port, "127.0.0.1", () => {
  console.log(`Meet Notes is running at http://127.0.0.1:${port}`);
});
