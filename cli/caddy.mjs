import { execSync, spawn as cpSpawn } from "child_process";
import { writeFileSync } from "fs";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import chalk from "chalk";
import ora from "ora";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "..");

function isCaddyInstalled() {
  try {
    execSync("caddy version", { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function installCaddy() {
  const spinner = ora("  Installing Caddy...").start();
  try {
    // Try Homebrew first (macOS/Linux)
    execSync("brew install caddy", { stdio: "pipe" });
    spinner.succeed("  Caddy installed via Homebrew");
    return true;
  } catch {
    spinner.fail("  Could not auto-install Caddy");
    console.log(chalk.dim("    Install manually: https://caddyserver.com/docs/install"));
    console.log(chalk.dim("    macOS: brew install caddy"));
    console.log(chalk.dim("    Linux: sudo apt install -y caddy"));
    return false;
  }
}

export async function startCaddy(port, domain) {
  if (!isCaddyInstalled()) {
    const installed = installCaddy();
    if (!installed) {
      throw new Error("Caddy is required for custom domain support");
    }
  }

  // Write a Caddyfile
  const caddyfile = `${domain} {\n  reverse_proxy localhost:${port}\n}\n`;
  const caddyfilePath = join(PROJECT_ROOT, "Caddyfile.local");
  writeFileSync(caddyfilePath, caddyfile);

  const spinner = ora(`  Starting Caddy for ${domain}...`).start();

  // Start Caddy in the background
  const caddyProc = cpSpawn("caddy", ["run", "--config", caddyfilePath], {
    stdio: "pipe",
    detached: false,
  });

  // Wait a moment for Caddy to start
  await new Promise((r) => setTimeout(r, 2000));

  if (caddyProc.exitCode !== null) {
    spinner.fail("  Caddy failed to start");
    throw new Error("Caddy process exited unexpectedly");
  }

  spinner.succeed(`  Caddy running — HTTPS active for ${domain}`);

  // Clean up Caddy on exit
  process.on("exit", () => caddyProc.kill("SIGTERM"));

  console.log(
    chalk.dim(`    Make sure ${domain} points to this machine's IP`)
  );
  console.log(
    chalk.dim("    Caddy will auto-provision a Let's Encrypt certificate\n")
  );

  return `https://${domain}`;
}
