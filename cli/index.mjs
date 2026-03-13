#!/usr/bin/env node

import { checkPrereqs } from "./prereqs.mjs";
import { promptPublicUrl, promptDomain, promptRepoPath } from "./prompts.mjs";
import { startCaddy } from "./caddy.mjs";
import { showBanner, showLiveBanner } from "./qr.mjs";
import { spawn, execSync } from "child_process";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join, resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { createServer } from "net";
import open from "open";
import chalk from "chalk";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");
const GREPY_HOME = join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".grepy"
);
const DB_PATH = join(GREPY_HOME, "grepy.db");

// Find a free port, starting from the preferred one
function findFreePort(preferred) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(preferred, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", () => {
      // Port in use — try next one
      const server2 = createServer();
      server2.listen(0, "127.0.0.1", () => {
        const { port } = server2.address();
        server2.close(() => resolve(port));
      });
      server2.on("error", reject);
    });
  });
}

async function main() {
  console.clear();
  showBanner();

  // 1. Check prerequisites
  const ok = await checkPrereqs();
  if (!ok) process.exit(1);

  // 2. Create data directory
  if (!existsSync(GREPY_HOME)) {
    mkdirSync(GREPY_HOME, { recursive: true });
  }

  // 3. Find a free port
  const preferredPort = parseInt(process.env.PORT || "3000", 10);
  const port = await findFreePort(preferredPort);
  if (port !== preferredPort) {
    console.log(chalk.yellow(`  Port ${preferredPort} in use — using ${port}\n`));
  }

  // 4. Set up env
  const envPath = join(PROJECT_ROOT, ".env");
  if (!existsSync(envPath)) {
    const secret =
      Math.random().toString(36).slice(2) +
      Math.random().toString(36).slice(2) +
      Math.random().toString(36).slice(2);
    writeFileSync(
      envPath,
      [
        `DATABASE_URL="file:${DB_PATH}"`,
        `NEXTAUTH_SECRET="${secret}"`,
        `NEXTAUTH_URL="http://localhost:${port}"`,
        `PORT=${port}`,
      ].join("\n") + "\n"
    );
  }

  // 5. Parse CLI args
  const args = process.argv.slice(2);
  let repoPath = null;
  const pathIdx = args.indexOf("--path");
  if (pathIdx !== -1 && args[pathIdx + 1]) {
    repoPath = resolve(args[pathIdx + 1]);
  }

  // 6. Ask for public URL preference
  const urlChoice = await promptPublicUrl();

  let publicUrl = `http://localhost:${port}`;

  // 7. Start Next.js server
  const nextBin = join(PROJECT_ROOT, "node_modules", ".bin", "next");
  const hasProductionBuild = existsSync(join(PROJECT_ROOT, ".next", "BUILD_ID"));
  const nextCmd = hasProductionBuild ? "start" : "dev";

  if (!hasProductionBuild) {
    console.log(chalk.dim("\n  No production build — starting in dev mode..."));
    console.log(chalk.dim("  (Run 'npm run build' for faster startup)\n"));
  } else {
    console.log("\n  Starting Grepy server...\n");
  }

  const serverProc = spawn(nextBin, [nextCmd, "-p", String(port)], {
    cwd: PROJECT_ROOT,
    stdio: "pipe",
    env: {
      ...process.env,
      NODE_ENV: hasProductionBuild ? "production" : "development",
      GREPY_REPO_PATH: repoPath || "",
      PORT: String(port),
    },
  });

  // Collect stderr for error reporting
  let stderrBuffer = "";

  // Wait for server to be ready
  await new Promise((resolvePromise, rejectPromise) => {
    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        const hint = stderrBuffer.includes("EADDRINUSE")
          ? "Port is already in use"
          : "Server did not start in time";
        rejectPromise(new Error(`${hint}. stderr:\n${stderrBuffer.slice(-500)}`));
      }
    }, 60000);

    const done = () => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        resolvePromise();
      }
    };

    const check = (data) => {
      const msg = data.toString();
      // Match Next.js 15 output: "✓ Ready in Xms" or "localhost:PORT"
      if (
        msg.includes("Ready in") ||
        msg.includes("ready in") ||
        msg.includes(`localhost:${port}`) ||
        msg.includes("compiled")
      ) {
        done();
      }
    };

    serverProc.stdout.on("data", check);
    serverProc.stderr.on("data", (data) => {
      stderrBuffer += data.toString();
      check(data);
    });

    serverProc.on("error", (err) => {
      if (!resolved) {
        resolved = true;
        clearTimeout(timeout);
        rejectPromise(err);
      }
    });

    serverProc.on("exit", (code) => {
      if (!resolved && code !== 0) {
        resolved = true;
        clearTimeout(timeout);
        const msg = stderrBuffer.includes("EADDRINUSE")
          ? `Port ${port} is already in use`
          : `Next.js exited with code ${code}`;
        rejectPromise(new Error(msg));
      }
    });
  });

  // 8. Start tunnel / reverse proxy if requested
  if (urlChoice === "domain") {
    try {
      const domain = await promptDomain();
      publicUrl = await startCaddy(port, domain);
    } catch (err) {
      console.error("  Failed to start Caddy:", err.message);
      console.log("  Continuing with local-only access.\n");
    }
  }

  // 9. Show the live banner with QR code
  showLiveBanner(publicUrl, `http://localhost:${port}`);

  // 10. Open browser
  try {
    await open(publicUrl);
  } catch {
    // Silently fail if no browser available
  }

  // Handle graceful shutdown
  const cleanup = () => {
    console.log("\n  Shutting down Grepy...\n");
    serverProc.kill("SIGTERM");
    process.exit(0);
  };
  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  // Keep alive
  await new Promise(() => {});
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
