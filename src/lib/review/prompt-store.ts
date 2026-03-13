import { readFile } from "fs/promises";
import { join } from "path";

export interface ReviewerMeta {
  slug: string;
  title: string;
  description: string;
  label: string;
  language: string;
  repository: string;
  stars: number;
  commentCount: number;
}

export interface ReviewerPrompt extends ReviewerMeta {
  body: string;
}

const DATA_DIR = join(process.cwd(), "data", "review");

let catalogCache: string | null = null;
let indexCache: ReviewerMeta[] | null = null;
let bodiesCache: Record<string, string> | null = null;

/**
 * Returns the compact catalog string (~374 KB) for the orchestrator.
 * Format: one line per prompt "slug|title|label|language"
 */
export async function getCatalog(): Promise<string> {
  if (!catalogCache) {
    catalogCache = await readFile(join(DATA_DIR, "reviewer-catalog.txt"), "utf-8");
  }
  return catalogCache;
}

/**
 * Returns the full index with descriptions for all prompts.
 */
export async function getIndex(): Promise<ReviewerMeta[]> {
  if (!indexCache) {
    const raw = await readFile(join(DATA_DIR, "reviewer-index.json"), "utf-8");
    try {
      indexCache = JSON.parse(raw);
    } catch {
      throw new Error("Failed to parse reviewer-index.json — file may be corrupted");
    }
  }
  return indexCache!;
}

/**
 * Loads the prompt bodies map (lazy, slug → body string).
 */
async function loadBodies(): Promise<Record<string, string>> {
  if (!bodiesCache) {
    const raw = await readFile(join(DATA_DIR, "reviewer-prompts.json"), "utf-8");
    try {
      bodiesCache = JSON.parse(raw);
    } catch {
      throw new Error("Failed to parse reviewer-prompts.json — file may be corrupted");
    }
  }
  return bodiesCache!;
}

/**
 * Returns a full prompt (metadata + body) for a given slug.
 * Merges index metadata with the body from the prompts file.
 */
export async function getPrompt(slug: string): Promise<ReviewerPrompt | null> {
  const [index, bodies] = await Promise.all([getIndex(), loadBodies()]);
  const meta = index.find((p) => p.slug === slug);
  const body = bodies[slug];
  if (!meta || !body) return null;
  return { ...meta, body };
}

/**
 * Returns full prompts for multiple slugs.
 */
export async function getPrompts(slugs: string[]): Promise<ReviewerPrompt[]> {
  const [index, bodies] = await Promise.all([getIndex(), loadBodies()]);
  const metaMap = new Map(index.map((p) => [p.slug, p]));
  return slugs
    .map((s) => {
      const meta = metaMap.get(s);
      const body = bodies[s];
      if (!meta || !body) return null;
      return { ...meta, body };
    })
    .filter((p): p is ReviewerPrompt => p !== null);
}

/**
 * Filter the index by label and/or language.
 */
export async function filterIndex(opts: {
  labels?: string[];
  languages?: string[];
}): Promise<ReviewerMeta[]> {
  const index = await getIndex();
  return index.filter((p) => {
    if (opts.labels?.length && !opts.labels.includes(p.label)) return false;
    if (opts.languages?.length && !opts.languages.includes(p.language)) return false;
    return true;
  });
}
