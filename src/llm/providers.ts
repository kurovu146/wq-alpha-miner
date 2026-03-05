import { getEnv } from "../config.ts";

export interface LLMProvider {
  /** Unique id per key: e.g. "gemini#0", "gemini#1" */
  id: string;
  /** Base provider id: e.g. "gemini" */
  providerId: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  /** RPD limit per key */
  maxRPD: number;
  priority: number;
  /** Requests per minute limit */
  rpmLimit: number;
  /** Which key index within the provider (0-based) */
  keyIndex: number;
}

// Providers with 70B-class models — preferred for complex refinement tasks
export const LARGE_MODEL_PROVIDERS = new Set(["cerebras", "sambanova", "openrouter"]);

interface ProviderDef {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  maxRPD: number;
  priority: number;
  rpmLimit: number;
}

const PROVIDER_DEFS: ProviderDef[] = [
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    maxRPD: 250,
    priority: 95,
    rpmLimit: 30,
  },
  {
    id: "cerebras",
    name: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    model: "llama-3.3-70b",
    maxRPD: 14400,
    priority: 90,
    rpmLimit: 30,
  },
  {
    id: "sambanova",
    name: "SambaNova",
    baseUrl: "https://api.sambanova.ai/v1",
    model: "Meta-Llama-3.3-70B-Instruct",
    maxRPD: 1_000_000,
    priority: 85,
    rpmLimit: 30,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "meta-llama/llama-3.3-70b-instruct:free",
    maxRPD: 1000,
    priority: 80,
    rpmLimit: 30,
  },
  {
    id: "mistral",
    name: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    model: "mistral-small-latest",
    maxRPD: 1_000_000,
    priority: 70,
    rpmLimit: 2,
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "llama-3.1-8b-instant",
    maxRPD: 14400,
    priority: 50,
    rpmLimit: 30,
  },
];

type ProviderId = "gemini" | "cerebras" | "sambanova" | "openrouter" | "mistral" | "groq";

const ENV_KEY_MAP: Record<ProviderId, keyof ReturnType<typeof getEnv>> = {
  gemini: "GEMINI_API_KEY",
  cerebras: "CEREBRAS_API_KEY",
  sambanova: "SAMBANOVA_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  mistral: "MISTRAL_API_KEY",
  groq: "GROQ_API_KEY",
};

/**
 * Returns all provider instances (one per API key).
 * Env format: GEMINI_API_KEY=key1,key2,key3 (comma-separated for multiple keys)
 * Each key becomes a separate LLMProvider with unique id like "gemini#0", "gemini#1".
 * Sorted by priority desc, then keyIndex asc.
 */
export function getAvailableProviders(): LLMProvider[] {
  const env = getEnv();
  const result: LLMProvider[] = [];

  for (const def of PROVIDER_DEFS) {
    const envKey = ENV_KEY_MAP[def.id as ProviderId];
    const raw = env[envKey] as string | undefined;
    if (!raw) continue;

    const keys = raw.split(",").map((k) => k.trim()).filter(Boolean);
    for (let i = 0; i < keys.length; i++) {
      result.push({
        id: keys.length === 1 ? def.id : `${def.id}#${i}`,
        providerId: def.id,
        name: def.name,
        baseUrl: def.baseUrl,
        model: def.model,
        apiKey: keys[i]!,
        maxRPD: def.maxRPD,
        priority: def.priority,
        rpmLimit: def.rpmLimit,
        keyIndex: i,
      });
    }
  }

  // Sort: priority desc, then keyIndex asc (use first key before second)
  return result.sort((a, b) => b.priority - a.priority || a.keyIndex - b.keyIndex);
}
