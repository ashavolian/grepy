import { execSync } from "child_process";
import chalk from "chalk";

export async function checkPrereqs() {
  let allGood = true;

  // Check Node.js version
  const nodeVersion = process.versions.node;
  const major = parseInt(nodeVersion.split(".")[0], 10);
  if (major < 20) {
    console.error(
      chalk.red(`  ✗ Node.js >= 20 required (found v${nodeVersion})`)
    );
    allGood = false;
  } else {
    console.log(chalk.green(`  ✓ Node.js v${nodeVersion}`));
  }

  // Check git
  try {
    const gitVersion = execSync("git --version", { encoding: "utf-8" }).trim();
    console.log(chalk.green(`  ✓ ${gitVersion}`));
  } catch {
    console.error(chalk.red("  ✗ git is not installed"));
    allGood = false;
  }

  return allGood;
}
