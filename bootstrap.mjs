/**
 * Bootstrap script — runs before Next.js loads to ensure the environment is ready.
 *
 * 1. Loads .env into process.env (before Next.js does its own loading)
 * 2. Ensures DATABASE_URL is set (defaults to ./prisma/grepy.db)
 * 3. Auto-generates NEXTAUTH_SECRET if missing
 * 4. Runs prisma db push to sync schema
 */
import { execSync } from "child_process";
import { existsSync, readFileSync, appendFileSync } from "fs";
import { randomBytes } from "crypto";
import { resolve } from "path";

const envPath = resolve(process.cwd(), ".env");

// Parse .env and load into process.env
function loadEnv() {
  if (!existsSync(envPath)) return {};
  const env = {};
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const match = line.match(/^([^#=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const val = match[2].trim().replace(/^["']|["']$/g, "");
      env[key] = val;
      // Set in process.env so Next.js picks it up
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  }
  return env;
}

const env = loadEnv();
let appended = "";

// 1. Default DATABASE_URL
if (!process.env.DATABASE_URL) {
  const dbUrl = `file:${resolve(process.cwd(), "prisma", "grepy.db")}`;
  process.env.DATABASE_URL = dbUrl;
  appended += `\nDATABASE_URL="${dbUrl}"`;
  console.log("> DATABASE_URL not set, defaulting to prisma/grepy.db");
}

// 2. Auto-generate NEXTAUTH_SECRET
if (!process.env.NEXTAUTH_SECRET || process.env.NEXTAUTH_SECRET === "replace-me-generate-with-openssl-rand-base64-32") {
  const generated = randomBytes(32).toString("base64");
  process.env.NEXTAUTH_SECRET = generated;
  appended += `\nNEXTAUTH_SECRET="${generated}"`;
  console.log("> NEXTAUTH_SECRET not set, auto-generated and saved to .env");
}

if (appended) {
  appendFileSync(envPath, appended + "\n");
}

// 3. Sync DB schema
console.log("> Syncing database schema...");
try {
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: process.env });
} catch {
  console.error("> Warning: prisma migrate deploy failed. You may need to run it manually.");
}
