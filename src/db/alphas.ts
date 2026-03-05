import { getDb } from "./connection.ts";

export interface AlphaRow {
  id: number;
  expression: string;
  strategy_hint: string;
  region: string;
  universe: string;
  delay: number;
  decay: number;
  neutralization: string;
  truncation: number;
  wq_alpha_id: string | null;
  sharpe: number | null;
  fitness: number | null;
  turnover: number | null;
  returns: number | null;
  drawdown: number | null;
  margin: number | null;
  long_count: number | null;
  short_count: number | null;
  checks_json: string | null;
  is_submittable: number;
  is_submitted: number;
  submit_result: string | null;
  parent_id: number | null;
  iteration: number;
  llm_provider: string;
  llm_model: string;
  llm_reasoning: string | null;
  status: string;
  error_message: string | null;
  created_at: number;
  simulated_at: number | null;
  submitted_at: number | null;
}

export interface InsertAlpha {
  expression: string;
  strategy_hint?: string;
  region?: string;
  universe?: string;
  delay?: number;
  decay?: number;
  neutralization?: string;
  truncation?: number;
  parent_id?: number | null;
  iteration?: number;
  llm_provider: string;
  llm_model: string;
  llm_reasoning?: string;
}

export function insertAlpha(alpha: InsertAlpha): number {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO alphas (
      expression, strategy_hint, region, universe, delay, decay,
      neutralization, truncation, parent_id, iteration,
      llm_provider, llm_model, llm_reasoning, created_at
    ) VALUES (
      $expression, $strategy_hint, $region, $universe, $delay, $decay,
      $neutralization, $truncation, $parent_id, $iteration,
      $llm_provider, $llm_model, $llm_reasoning, $created_at
    )
  `);
  const result = stmt.run({
    $expression: alpha.expression,
    $strategy_hint: alpha.strategy_hint ?? "",
    $region: alpha.region ?? "USA",
    $universe: alpha.universe ?? "TOP3000",
    $delay: alpha.delay ?? 1,
    $decay: alpha.decay ?? 6,
    $neutralization: alpha.neutralization ?? "SUBINDUSTRY",
    $truncation: alpha.truncation ?? 0.08,
    $parent_id: alpha.parent_id ?? null,
    $iteration: alpha.iteration ?? 0,
    $llm_provider: alpha.llm_provider,
    $llm_model: alpha.llm_model,
    $llm_reasoning: alpha.llm_reasoning ?? null,
    $created_at: Date.now(),
  });
  return Number(result.lastInsertRowid);
}

export function updateAlphaSimResult(
  id: number,
  data: {
    wq_alpha_id?: string;
    sharpe?: number;
    fitness?: number;
    turnover?: number;
    returns?: number;
    drawdown?: number;
    margin?: number;
    long_count?: number;
    short_count?: number;
    checks_json?: string;
    is_submittable?: boolean;
    status: string;
    error_message?: string;
  },
): void {
  const db = getDb();
  db.prepare(`
    UPDATE alphas SET
      wq_alpha_id = COALESCE($wq_alpha_id, wq_alpha_id),
      sharpe = COALESCE($sharpe, sharpe),
      fitness = COALESCE($fitness, fitness),
      turnover = COALESCE($turnover, turnover),
      returns = COALESCE($returns, returns),
      drawdown = COALESCE($drawdown, drawdown),
      margin = COALESCE($margin, margin),
      long_count = COALESCE($long_count, long_count),
      short_count = COALESCE($short_count, short_count),
      checks_json = COALESCE($checks_json, checks_json),
      is_submittable = COALESCE($is_submittable, is_submittable),
      status = $status,
      error_message = $error_message,
      simulated_at = $simulated_at
    WHERE id = $id
  `).run({
    $id: id,
    $wq_alpha_id: data.wq_alpha_id ?? null,
    $sharpe: data.sharpe ?? null,
    $fitness: data.fitness ?? null,
    $turnover: data.turnover ?? null,
    $returns: data.returns ?? null,
    $drawdown: data.drawdown ?? null,
    $margin: data.margin ?? null,
    $long_count: data.long_count ?? null,
    $short_count: data.short_count ?? null,
    $checks_json: data.checks_json ?? null,
    $is_submittable: data.is_submittable ? 1 : 0,
    $status: data.status,
    $error_message: data.error_message ?? null,
    $simulated_at: Date.now(),
  });
}

export function updateAlphaSubmit(
  id: number,
  data: { is_submitted: boolean; submit_result?: string; status: string },
): void {
  const db = getDb();
  db.prepare(`
    UPDATE alphas SET
      is_submitted = $is_submitted,
      submit_result = $submit_result,
      status = $status,
      submitted_at = $submitted_at
    WHERE id = $id
  `).run({
    $id: id,
    $is_submitted: data.is_submitted ? 1 : 0,
    $submit_result: data.submit_result ?? null,
    $status: data.status,
    $submitted_at: Date.now(),
  });
}

export function getAlphaById(id: number): AlphaRow | null {
  return getDb().prepare("SELECT * FROM alphas WHERE id = ?").get(id) as AlphaRow | null;
}

export function getAlphasByStatus(status: string, limit = 50): AlphaRow[] {
  return getDb()
    .prepare("SELECT * FROM alphas WHERE status = ? ORDER BY created_at DESC LIMIT ?")
    .all(status, limit) as AlphaRow[];
}

export function getSubmittableAlphas(): AlphaRow[] {
  return getDb()
    .prepare(
      "SELECT * FROM alphas WHERE is_submittable = 1 AND is_submitted = 0 ORDER BY fitness DESC",
    )
    .all() as AlphaRow[];
}

export function getAlphaHistory(opts: {
  limit?: number;
  submittableOnly?: boolean;
  sortBy?: "fitness" | "sharpe" | "created_at";
}): AlphaRow[] {
  const sort = opts.sortBy ?? "fitness";
  const where = opts.submittableOnly ? "WHERE is_submittable = 1" : "";
  const limit = opts.limit ?? 50;
  return getDb()
    .prepare(`SELECT * FROM alphas ${where} ORDER BY ${sort} DESC NULLS LAST LIMIT ?`)
    .all(limit) as AlphaRow[];
}

export function getTopAlphasByStrategy(strategyHint: string, limit = 10): AlphaRow[] {
  return getDb()
    .prepare(
      "SELECT * FROM alphas WHERE strategy_hint = ? AND sharpe IS NOT NULL ORDER BY sharpe DESC LIMIT ?",
    )
    .all(strategyHint, limit) as AlphaRow[];
}

export function getAlphaStats(): {
  total: number;
  simulated: number;
  submitted: number;
  submittable: number;
  failed: number;
  avgSharpe: number | null;
  avgFitness: number | null;
  bestSharpe: number | null;
  bestFitness: number | null;
} {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'simulated' THEN 1 ELSE 0 END) as simulated,
      SUM(CASE WHEN is_submitted = 1 THEN 1 ELSE 0 END) as submitted,
      SUM(CASE WHEN is_submittable = 1 THEN 1 ELSE 0 END) as submittable,
      SUM(CASE WHEN status IN ('failed','error') THEN 1 ELSE 0 END) as failed,
      AVG(CASE WHEN sharpe IS NOT NULL THEN sharpe END) as avgSharpe,
      AVG(CASE WHEN fitness IS NOT NULL THEN fitness END) as avgFitness,
      MAX(sharpe) as bestSharpe,
      MAX(fitness) as bestFitness
    FROM alphas`,
    )
    .get() as Record<string, number | null>;
  return {
    total: row.total ?? 0,
    simulated: row.simulated ?? 0,
    submitted: row.submitted ?? 0,
    submittable: row.submittable ?? 0,
    failed: row.failed ?? 0,
    avgSharpe: row.avgSharpe ?? null,
    avgFitness: row.avgFitness ?? null,
    bestSharpe: row.bestSharpe ?? null,
    bestFitness: row.bestFitness ?? null,
  };
}

// Provider usage tracking
export function logProviderUsage(data: {
  provider: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
  success?: boolean;
  errorMessage?: string;
}): void {
  getDb()
    .prepare(
      `INSERT INTO provider_usage (provider, model, called_at, tokens_in, tokens_out, success, error_message)
     VALUES ($provider, $model, $called_at, $tokens_in, $tokens_out, $success, $error_message)`,
    )
    .run({
      $provider: data.provider,
      $model: data.model,
      $called_at: Date.now(),
      $tokens_in: data.tokensIn ?? 0,
      $tokens_out: data.tokensOut ?? 0,
      $success: data.success !== false ? 1 : 0,
      $error_message: data.errorMessage ?? null,
    });
}

export function getProviderUsageToday(provider: string): number {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const row = getDb()
    .prepare("SELECT COUNT(*) as cnt FROM provider_usage WHERE provider = ? AND called_at >= ?")
    .get(provider, startOfDay.getTime()) as { cnt: number };
  return row.cnt;
}

export function getProviderStats(): Array<{
  provider: string;
  model: string;
  todayCalls: number;
  totalCalls: number;
  successRate: number;
}> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  return getDb()
    .prepare(
      `SELECT
      provider, model,
      SUM(CASE WHEN called_at >= ? THEN 1 ELSE 0 END) as todayCalls,
      COUNT(*) as totalCalls,
      ROUND(AVG(success) * 100, 1) as successRate
    FROM provider_usage
    GROUP BY provider, model`,
    )
    .all(startOfDay.getTime()) as Array<{
    provider: string;
    model: string;
    todayCalls: number;
    totalCalls: number;
    successRate: number;
  }>;
}

// Mining session tracking
export function startMiningSession(): number {
  const result = getDb()
    .prepare("INSERT INTO mining_sessions (started_at) VALUES (?)")
    .run(Date.now());
  return Number(result.lastInsertRowid);
}

export function updateMiningSession(
  id: number,
  data: {
    ended_at?: number;
    alphas_generated?: number;
    alphas_submitted?: number;
    best_sharpe?: number;
    best_fitness?: number;
    status?: string;
  },
): void {
  const sets: string[] = [];
  const params: Record<string, unknown> = { $id: id };
  for (const [key, val] of Object.entries(data)) {
    if (val !== undefined) {
      sets.push(`${key} = $${key}`);
      params[`$${key}`] = val;
    }
  }
  if (sets.length === 0) return;
  getDb().prepare(`UPDATE mining_sessions SET ${sets.join(", ")} WHERE id = $id`).run(params as Record<string, string | number | null>);
}
