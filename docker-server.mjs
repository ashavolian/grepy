/**
 * Docker-specific server wrapper.
 *
 * Runs the Next.js standalone server as a child process on an internal port,
 * then creates a front-facing HTTP server that proxies all HTTP requests.
 */
import { createServer, request as httpRequest } from "http";
import { spawn as childSpawn } from "child_process";

const port = parseInt(process.env.PORT || "3000", 10);
const internalPort = port + 1; // standalone Next.js runs here

// ---------------------------------------------------------------------------
// Start the standalone Next.js server as a child process
// ---------------------------------------------------------------------------
console.log(`[server] Starting Next.js standalone on internal port ${internalPort}`);

const nextProcess = childSpawn("node", ["server.js"], {
  cwd: process.cwd(),
  stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, PORT: String(internalPort), HOSTNAME: "127.0.0.1" },
});

nextProcess.stdout.on("data", (data) => process.stdout.write(data));
nextProcess.stderr.on("data", (data) => process.stderr.write(data));
nextProcess.on("exit", (code) => {
  console.error(`[server] Next.js process exited with code ${code}`);
  process.exit(code || 1);
});

// Wait for the Next.js server to be ready
function waitForNextReady() {
  return new Promise((resolve) => {
    const check = () => {
      fetch(`http://127.0.0.1:${internalPort}/api/auth/method`)
        .then(() => resolve())
        .catch(() => setTimeout(check, 200));
    };
    setTimeout(check, 500);
  });
}

waitForNextReady().then(() => {
  console.log(`[server] Next.js standalone is ready on port ${internalPort}`);

  // ---------------------------------------------------------------------------
  // Front-facing proxy server
  // ---------------------------------------------------------------------------
  const server = createServer((req, res) => {
    const proxyReq = httpRequest(
      {
        hostname: "127.0.0.1",
        port: internalPort,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );

    proxyReq.on("error", (err) => {
      console.error("[proxy] Error:", err.message);
      if (!res.headersSent) {
        res.writeHead(502);
        res.end("Bad Gateway");
      }
    });

    req.pipe(proxyReq);
  });

  // Proxy WebSocket upgrades to the internal server
  server.on("upgrade", (req, socket, head) => {
    const proxyReq = httpRequest({
      hostname: "127.0.0.1",
      port: internalPort,
      path: req.url,
      method: req.method,
      headers: req.headers,
    });

    proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\n` +
        Object.entries(proxyRes.headers)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\r\n") +
        "\r\n\r\n"
      );
      proxySocket.pipe(socket);
      socket.pipe(proxySocket);
    });

    proxyReq.on("error", () => socket.destroy());
    proxyReq.end();
  });

  server.listen(port, "0.0.0.0", () => {
    console.log(`> Ready on http://0.0.0.0:${port}`);
  });
});
