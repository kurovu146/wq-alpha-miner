import { z } from "zod";

const envSchema = z.object({
  // WQ BRAIN
  WQ_USERNAME: z.string().min(1),
  WQ_PASSWORD: z.string().min(1),

  // LLM providers (at least one required — validated at runtime)
  GEMINI_API_KEY: z.string().optional(),
  CEREBRAS_API_KEY: z.string().optional(),
  SAMBANOVA_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  MISTRAL_API_KEY: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),

  // Mining settings
  MINE_ROUNDS: z.coerce.number().int().positive().default(5),
  MINE_BATCH: z.coerce.number().int().positive().default(3),
  MINE_REGION: z.string().default("USA"),
  MINE_UNIVERSE: z.string().default("TOP3000"),
  MINE_DELAY: z.coerce.number().int().nonnegative().default(1),
  MINE_DECAY: z.coerce.number().int().nonnegative().default(6),
  MINE_NEUTRALIZATION: z.string().default("SUBINDUSTRY"),
  MINE_TRUNCATION: z.coerce.number().default(0.08),

  DEBUG: z.string().optional(),
});

type Env = z.infer<typeof envSchema>;

let _env: Env | null = null;

export function getEnv(): Env {
  if (!_env) {
    const result = envSchema.safeParse(process.env);
    if (!result.success) {
      console.error("✗ Invalid environment variables:");
      for (const issue of result.error.issues) {
        console.error(`  ${issue.path.join(".")}: ${issue.message}`);
      }
      process.exit(1);
    }
    _env = result.data;
  }
  return _env;
}
