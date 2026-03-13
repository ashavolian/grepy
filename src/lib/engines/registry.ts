import type { CodingEngine, EngineId } from "./types";
import { AnthropicEngine } from "./anthropic";

const engines: Map<EngineId, CodingEngine> = new Map();

// Register built-in engines
engines.set("anthropic", new AnthropicEngine());

export function getEngine(id: EngineId): CodingEngine {
  const engine = engines.get(id);
  if (!engine) {
    throw new Error(`Unknown engine: ${id}. Available: ${Array.from(engines.keys()).join(", ")}`);
  }
  return engine;
}

export function getAllEngines(): CodingEngine[] {
  return Array.from(engines.values());
}

export async function getAvailableEngines(): Promise<CodingEngine[]> {
  const results: CodingEngine[] = [];
  for (const engine of engines.values()) {
    if (await engine.isAvailable()) {
      results.push(engine);
    }
  }
  return results;
}

export function registerEngine(engine: CodingEngine): void {
  engines.set(engine.id, engine);
}
