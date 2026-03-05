import { z } from "zod";

// Simulation request
export const SimulationSettingsSchema = z.object({
  instrumentType: z.string().default("EQUITY"),
  region: z.string().default("USA"),
  universe: z.string().default("TOP3000"),
  delay: z.number().int().default(1),
  decay: z.number().int().default(6),
  neutralization: z.string().default("SUBINDUSTRY"),
  truncation: z.number().default(0.08),
  pasteurization: z.string().default("ON"),
  unitHandling: z.string().default("VERIFY"),
  nanHandling: z.string().default("OFF"),
  language: z.string().default("FASTEXPR"),
  visualization: z.boolean().default(false),
});

export type SimulationSettings = z.infer<typeof SimulationSettingsSchema>;

export const SimulationRequestSchema = z.object({
  type: z.string().default("REGULAR"),
  settings: SimulationSettingsSchema,
  regular: z.string(), // the alpha expression
});

export type SimulationRequest = z.infer<typeof SimulationRequestSchema>;

// Simulation progress response
export const SimulationProgressSchema = z.object({
  is: z.number().optional(), // e.g. 100 for % done
});

// Alpha result from /alphas/{id}
export const AlphaCheckSchema = z.object({
  name: z.string(),
  result: z.string(), // "PASS" | "FAIL" | "WARNING"
  value: z.unknown().optional(),
  limit: z.unknown().optional(),
});

export type AlphaCheck = z.infer<typeof AlphaCheckSchema>;

export const AlphaResultSchema = z.object({
  id: z.union([z.string(), z.number()]),
  is: z.object({
    sharpe: z.number().optional(),
    fitness: z.number().optional(),
    turnover: z.number().optional(),
    returns: z.number().optional(),
    drawdown: z.number().optional(),
    margin: z.number().optional(),
    longCount: z.number().optional(),
    shortCount: z.number().optional(),
  }).passthrough().optional(),
  checks: z.array(AlphaCheckSchema).optional(),
});

export type AlphaResult = z.infer<typeof AlphaResultSchema>;

// Simulation status response
export const SimulationStatusSchema = z.object({
  alpha: z.union([z.string(), z.number()]).optional(),
  status: z.string().optional(), // "DONE" | "ERROR" etc.
  progress: SimulationProgressSchema.optional(),
  error: z.string().optional(),
  message: z.string().optional(),
});

export type SimulationStatus = z.infer<typeof SimulationStatusSchema>;
