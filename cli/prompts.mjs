import { select, input } from "@inquirer/prompts";
import chalk from "chalk";

export async function promptPublicUrl() {
  console.log("");
  const choice = await select({
    message: chalk.bold("  Make Grepy accessible publicly?"),
    choices: [
      {
        name: "Custom domain (Caddy + auto-HTTPS)",
        value: "domain",
        description: "Use your own domain with automatic SSL certificates",
      },
      {
        name: "Skip (local only)",
        value: "local",
        description: "Access only from this machine at localhost:3000",
      },
    ],
  });
  return choice;
}

export async function promptDomain() {
  const domain = await input({
    message: chalk.bold("  Enter your domain:"),
    validate: (val) => {
      if (!val.trim()) return "Please enter a domain";
      if (!val.includes(".")) return "Enter a valid domain (e.g. grepy.example.com)";
      return true;
    },
  });
  return domain.trim();
}

export async function promptRepoPath() {
  const repoPath = await input({
    message: "  Path to your git repository:",
    default: process.cwd(),
    validate: (val) => {
      if (!val.trim()) return "Please enter a path";
      return true;
    },
  });
  return repoPath;
}
