#!/usr/bin/env npx tsx
/**
 * Parses awesome-reviewers .md files and builds:
 * 1. reviewer-index.json  — compact index (slug, title, description, label, language, stars)
 * 2. reviewer-prompts.json — full prompt bodies keyed by slug
 *
 * Usage: npx tsx scripts/build-reviewer-prompts.ts [path-to-_reviewers]
 * Defaults to /tmp/awesome-reviewers/_reviewers
 */

import { readdir, readFile, writeFile, mkdir } from "fs/promises";
import { join, basename } from "path";

interface PromptIndex {
  slug: string;
  title: string;
  description: string;
  label: string;
  language: string;
  repository: string;
  stars: number;
  commentCount: number;
}

interface PromptFull {
  slug: string;
  title: string;
  description: string;
  label: string;
  language: string;
  repository: string;
  stars: number;
  commentCount: number;
  body: string;
}

function parseFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return { meta: {}, body: content.trim() };

  const meta: Record<string, string> = {};
  // Simple YAML parser for flat key-value pairs (handles quoted and unquoted values, multi-line descriptions)
  let currentKey = "";
  let currentValue = "";
  for (const line of match[1].split("\n")) {
    const kvMatch = line.match(/^(\w[\w_]*)\s*:\s*(.*)$/);
    if (kvMatch) {
      if (currentKey) meta[currentKey] = currentValue.trim();
      currentKey = kvMatch[1];
      currentValue = kvMatch[2].replace(/^["']|["']$/g, "");
    } else if (currentKey) {
      // Continuation line for multi-line values
      currentValue += " " + line.trim();
    }
  }
  if (currentKey) meta[currentKey] = currentValue.trim();

  return { meta, body: match[2].trim() };
}

async function main() {
  const reviewersDir = process.argv[2] || "/tmp/awesome-reviewers/_reviewers";
  const outDir = join(process.cwd(), "data", "review");
  await mkdir(outDir, { recursive: true });

  const files = (await readdir(reviewersDir)).filter((f) => f.endsWith(".md"));
  console.log(`Processing ${files.length} prompt files...`);

  const index: PromptIndex[] = [];
  const prompts: Record<string, PromptFull> = {};

  for (const file of files) {
    const slug = basename(file, ".md");
    const content = await readFile(join(reviewersDir, file), "utf-8");
    const { meta, body } = parseFrontmatter(content);

    const entry: PromptFull = {
      slug,
      title: meta.title || slug,
      description: (meta.description || "").replace(/^["']|["']$/g, ""),
      label: meta.label || "",
      language: meta.language || "",
      repository: meta.repository || "",
      stars: parseInt(meta.repository_stars || "0", 10) || 0,
      commentCount: parseInt(meta.comments_count || "0", 10) || 0,
      body,
    };

    index.push({
      slug: entry.slug,
      title: entry.title,
      description: entry.description,
      label: entry.label,
      language: entry.language,
      repository: entry.repository,
      stars: entry.stars,
      commentCount: entry.commentCount,
    });

    prompts[slug] = entry;
  }

  // Sort index by stars descending for relevance
  index.sort((a, b) => b.stars - a.stars);

  // Compact orchestrator index: just what the orchestrator needs to pick prompts
  // Format: one line per prompt "slug|title|label|language" — very token-efficient
  const compactLines = index.map(
    (p) => `${p.slug}|${p.title}|${p.label}|${p.language}`
  );
  await writeFile(join(outDir, "reviewer-catalog.txt"), compactLines.join("\n"));

  // Full index with descriptions (for UI display, filtering)
  await writeFile(join(outDir, "reviewer-index.json"), JSON.stringify(index));

  // Prompt bodies only (slug → body string, no duplicate metadata)
  const bodies: Record<string, string> = {};
  for (const [slug, p] of Object.entries(prompts)) {
    bodies[slug] = p.body;
  }
  await writeFile(join(outDir, "reviewer-prompts.json"), JSON.stringify(bodies));

  // Stats
  const labels = new Map<string, number>();
  for (const p of index) {
    labels.set(p.label, (labels.get(p.label) || 0) + 1);
  }
  const topLabels = [...labels.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);

  const catalogSize = compactLines.join("\n").length;
  console.log(`\nDone! Generated:`);
  console.log(`  ${outDir}/reviewer-catalog.txt (${index.length} entries, ${(catalogSize / 1024).toFixed(0)} KB)`);
  console.log(`  ${outDir}/reviewer-index.json (${(JSON.stringify(index).length / 1024).toFixed(0)} KB)`);
  console.log(`  ${outDir}/reviewer-prompts.json (${(JSON.stringify(prompts).length / 1024 / 1024).toFixed(1)} MB)`);
  console.log(`\nTop labels:`);
  for (const [label, count] of topLabels) {
    console.log(`  ${label}: ${count}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
