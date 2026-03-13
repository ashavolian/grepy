/**
 * Custom Next.js server.
 *
 * Usage: node server.mjs [--dev] [-p PORT]
 *
 * In development, this replaces `next dev`. In production, it replaces `next start`.
 */

// Bootstrap must run before Next.js loads so process.env is populated
await import("./bootstrap.mjs");

import { createServer } from "http";
import next from "next";
import { parse } from "url";

const dev = process.argv.includes("--dev") || process.env.NODE_ENV !== "production";
const portIdx = process.argv.indexOf("-p");
const port = portIdx !== -1 ? parseInt(process.argv[portIdx + 1], 10) : parseInt(process.env.PORT || "3000", 10);

// ---------------------------------------------------------------------------
// Next.js Server
// ---------------------------------------------------------------------------

const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url || "", true);
    handle(req, res, parsedUrl);
  });

  let currentPort = port;

  function tryListen() {
    server.listen(currentPort, () => {
      console.log(`> Ready on http://localhost:${currentPort}`);
      console.log(`> Mode: ${dev ? "development" : "production"}`);
    });
  }

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE" && currentPort < port + 10) {
      console.warn(`> Port ${currentPort} is in use, trying ${currentPort + 1}...`);
      currentPort++;
      tryListen();
    } else {
      throw err;
    }
  });

  tryListen();
});
