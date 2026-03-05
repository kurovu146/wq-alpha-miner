import { logger } from "../logger.ts";
import { MAX_REFINE_ITERATIONS } from "../brain/constants.ts";
import { simulateAlpha } from "../brain/simulator.ts";
import { submitAlpha, checkAlphaSubmittable } from "../brain/submitter.ts";
import type { AlphaResult } from "../brain/types.ts";
import { RoundRobinScheduler } from "../llm/round-robin.ts";
import { chatCompletion, type ChatMessage } from "../llm/client.ts";
import { getSystemPrompt, getGeneratePrompt, getRefinePrompt } from "../llm/prompts.ts";
import type { StrategyHint } from "../brain/constants.ts";
import { StrategyRotator, getStrategyContext } from "./strategy.ts";
import { classifyAlpha, buildRefineMetrics } from "./feedback.ts";
import { validateExpression } from "./validator.ts";
import {
  insertAlpha,
  updateAlphaSimResult,
  updateAlphaSubmit,
  startMiningSession,
  updateMiningSession,
  getEnv,
} from "./pipeline-imports.ts";

export interface MineOptions {
  rounds: number;
  batch: number;
  continuous: boolean;
  strategy?: StrategyHint;
  autoSubmit: boolean;
}

const DEFAULT_OPTIONS: MineOptions = {
  rounds: 5,
  batch: 3,
  continuous: false,
  autoSubmit: true,
};

let _aborted = false;

export function abortMining(): void {
  _aborted = true;
}

export function isAborted(): boolean {
  return _aborted;
}

/**
 * Main mining loop. Generates alphas, simulates, classifies, and refines.
 */
export async function runMiningPipeline(opts: Partial<MineOptions> = {}): Promise<void> {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  const env = getEnv();
  _aborted = false;

  const scheduler = new RoundRobinScheduler();
  const rotator = new StrategyRotator(options.strategy);
  const systemPrompt = getSystemPrompt();
  const sessionId = startMiningSession();

  let totalGenerated = 0;
  let totalSubmitted = 0;
  let bestSharpe = -Infinity;
  let bestFitness = -Infinity;

  const totalRounds = options.continuous ? Infinity : options.rounds;

  logger.info(
    `Mining started — ${options.continuous ? "continuous" : `${options.rounds} rounds`}, batch ${options.batch}`,
  );

  try {
    for (let round = 1; round <= totalRounds; round++) {
      if (_aborted) {
        logger.info("Mining aborted by user");
        break;
      }

      logger.info(`\n━━━ Round ${round}${options.continuous ? "" : `/${options.rounds}`} ━━━`);

      // Generate a batch of alphas in parallel
      const promises: Promise<void>[] = [];
      for (let i = 0; i < options.batch; i++) {
        const strategy = rotator.next();
        promises.push(
          processOneAlpha(scheduler, systemPrompt, strategy, env, options.autoSubmit).then(
            (result) => {
              totalGenerated++;
              if (result.submitted) totalSubmitted++;
              if (result.bestSharpe > bestSharpe) bestSharpe = result.bestSharpe;
              if (result.bestFitness > bestFitness) bestFitness = result.bestFitness;
            },
          ),
        );
      }

      await Promise.allSettled(promises);

      updateMiningSession(sessionId, {
        alphas_generated: totalGenerated,
        alphas_submitted: totalSubmitted,
        best_sharpe: bestSharpe === -Infinity ? undefined : bestSharpe,
        best_fitness: bestFitness === -Infinity ? undefined : bestFitness,
      });

      logger.info(
        `Round ${round} done — total: ${totalGenerated} generated, ${totalSubmitted} submitted`,
      );
    }
  } finally {
    updateMiningSession(sessionId, {
      ended_at: Date.now(),
      alphas_generated: totalGenerated,
      alphas_submitted: totalSubmitted,
      best_sharpe: bestSharpe === -Infinity ? undefined : bestSharpe,
      best_fitness: bestFitness === -Infinity ? undefined : bestFitness,
      status: _aborted ? "aborted" : "completed",
    });

    logger.info(
      `\nMining session ended — ${totalGenerated} generated, ${totalSubmitted} submitted, best sharpe: ${bestSharpe === -Infinity ? "N/A" : bestSharpe.toFixed(3)}, best fitness: ${bestFitness === -Infinity ? "N/A" : bestFitness.toFixed(3)}`,
    );
  }
}

interface AlphaProcessResult {
  submitted: boolean;
  bestSharpe: number;
  bestFitness: number;
}

async function processOneAlpha(
  scheduler: RoundRobinScheduler,
  systemPrompt: string,
  strategy: StrategyHint,
  env: ReturnType<typeof getEnv>,
  autoSubmit: boolean,
): Promise<AlphaProcessResult> {
  let bestSharpe = -Infinity;
  let bestFitness = -Infinity;
  let submitted = false;

  try {
    // Step 1: Generate alpha expression
    const provider = scheduler.getNextProvider(false);
    if (!provider) {
      logger.warn("No LLM providers available — skipping");
      return { submitted: false, bestSharpe, bestFitness };
    }

    const context = getStrategyContext(strategy);
    const userPrompt = getGeneratePrompt(strategy, context);
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];

    const { content } = await chatCompletion(provider, messages, {
      temperature: 0.8,
      maxTokens: 256,
    });
    scheduler.reportSuccess(provider.id);

    // Step 2: Validate
    const validation = validateExpression(content);
    if (!validation.valid) {
      logger.warn(`Invalid expression from ${provider.id}: ${validation.errors.join("; ")}`);
      return { submitted: false, bestSharpe, bestFitness };
    }

    const expression = validation.expression;
    logger.info(`Generated [${strategy}] via ${provider.id}: ${expression.slice(0, 80)}`);

    // Step 3: Insert into DB
    const alphaId = insertAlpha({
      expression,
      strategy_hint: strategy,
      region: env.MINE_REGION,
      universe: env.MINE_UNIVERSE,
      delay: env.MINE_DELAY,
      decay: env.MINE_DECAY,
      neutralization: env.MINE_NEUTRALIZATION,
      truncation: env.MINE_TRUNCATION,
      llm_provider: provider.id,
      llm_model: provider.model,
    });

    // Step 4: Simulate
    const simResult = await simulateAndSave(alphaId, expression, env);
    if (!simResult) return { submitted: false, bestSharpe, bestFitness };

    // Track best metrics
    const cls = classifyAlpha(simResult);
    if (cls.sharpe > bestSharpe) bestSharpe = cls.sharpe;
    if (cls.fitness > bestFitness) bestFitness = cls.fitness;

    logger.info(
      `  → ${cls.classification.toUpperCase()}: sharpe=${cls.sharpe.toFixed(3)}, fitness=${cls.fitness.toFixed(3)}, turnover=${cls.turnover.toFixed(3)}`,
    );

    // Step 5: Handle classification
    if (cls.classification === "submit") {
      if (autoSubmit) {
        submitted = await trySubmit(alphaId, String(simResult.id));
      } else {
        logger.info(`  Alpha #${alphaId} is submittable — use 'submit ${alphaId}' to submit`);
      }
    } else if (cls.classification === "refine") {
      // Refinement loop
      const refined = await refineLoop(
        scheduler,
        systemPrompt,
        alphaId,
        expression,
        simResult,
        cls.feedback,
        strategy,
        env,
        autoSubmit,
      );
      if (refined.submitted) submitted = true;
      if (refined.bestSharpe > bestSharpe) bestSharpe = refined.bestSharpe;
      if (refined.bestFitness > bestFitness) bestFitness = refined.bestFitness;
    }
    // discard: do nothing, already logged
  } catch (err) {
    logger.error(`Pipeline error: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { submitted, bestSharpe, bestFitness };
}

async function simulateAndSave(
  dbId: number,
  expression: string,
  env: ReturnType<typeof getEnv>,
): Promise<AlphaResult | null> {
  try {
    updateAlphaSimResult(dbId, { status: "simulating" });

    const result = await simulateAlpha(expression, {
      region: env.MINE_REGION,
      universe: env.MINE_UNIVERSE,
      delay: env.MINE_DELAY,
      decay: env.MINE_DECAY,
      neutralization: env.MINE_NEUTRALIZATION,
      truncation: env.MINE_TRUNCATION,
    });

    const is = result.is ?? {};
    const checksJson = result.checks ? JSON.stringify(result.checks) : null;
    const allChecksPassed = result.checks?.every((c) => c.result !== "FAIL") ?? false;

    updateAlphaSimResult(dbId, {
      wq_alpha_id: String(result.id),
      sharpe: is.sharpe,
      fitness: is.fitness,
      turnover: is.turnover,
      returns: is.returns,
      drawdown: is.drawdown,
      margin: is.margin,
      long_count: is.longCount,
      short_count: is.shortCount,
      checks_json: checksJson ?? undefined,
      is_submittable: allChecksPassed,
      status: "simulated",
    });

    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error(`  Simulation failed: ${msg}`);
    updateAlphaSimResult(dbId, { status: "failed", error_message: msg });
    return null;
  }
}

async function trySubmit(dbId: number, wqAlphaId: string): Promise<boolean> {
  try {
    const canSubmit = await checkAlphaSubmittable(wqAlphaId);
    if (!canSubmit) {
      logger.warn(`  Alpha #${dbId} not submittable (checks failed)`);
      return false;
    }

    const result = await submitAlpha(wqAlphaId);
    updateAlphaSubmit(dbId, {
      is_submitted: result.success,
      submit_result: result.message ?? result.status,
      status: result.success ? "submitted" : "failed",
    });

    if (result.success) {
      logger.success(`  Alpha #${dbId} submitted successfully!`);
    } else {
      logger.warn(`  Alpha #${dbId} submit failed: ${result.message}`);
    }
    return result.success;
  } catch (err) {
    logger.error(`  Submit error: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function refineLoop(
  scheduler: RoundRobinScheduler,
  systemPrompt: string,
  parentId: number,
  expression: string,
  lastResult: AlphaResult,
  feedback: string,
  strategy: StrategyHint,
  env: ReturnType<typeof getEnv>,
  autoSubmit: boolean,
): Promise<AlphaProcessResult> {
  let currentExpr = expression;
  let currentResult = lastResult;
  let currentFeedback = feedback;
  let bestSharpe = -Infinity;
  let bestFitness = -Infinity;
  let submitted = false;

  for (let iter = 1; iter <= MAX_REFINE_ITERATIONS; iter++) {
    if (_aborted) break;

    logger.info(`  Refine iteration ${iter}/${MAX_REFINE_ITERATIONS}`);

    const provider = scheduler.getNextProvider(true); // prefer 70B for refinement
    if (!provider) {
      logger.warn("  No LLM providers available for refinement");
      break;
    }

    const metrics = buildRefineMetrics(currentResult);
    const userPrompt = getRefinePrompt(currentExpr, metrics, currentFeedback);
    const messages: ChatMessage[] = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ];

    try {
      const { content } = await chatCompletion(provider, messages, {
        temperature: 0.6, // lower temp for refinement
        maxTokens: 256,
      });
      scheduler.reportSuccess(provider.id);

      const validation = validateExpression(content);
      if (!validation.valid) {
        logger.warn(`  Invalid refined expression: ${validation.errors.join("; ")}`);
        break;
      }

      const refinedExpr = validation.expression;
      if (refinedExpr === currentExpr) {
        logger.info("  Refinement produced same expression — stopping");
        break;
      }

      // Insert refined alpha
      const refinedId = insertAlpha({
        expression: refinedExpr,
        strategy_hint: strategy,
        region: env.MINE_REGION,
        universe: env.MINE_UNIVERSE,
        delay: env.MINE_DELAY,
        decay: env.MINE_DECAY,
        neutralization: env.MINE_NEUTRALIZATION,
        truncation: env.MINE_TRUNCATION,
        parent_id: parentId,
        iteration: iter,
        llm_provider: provider.id,
        llm_model: provider.model,
      });

      // Simulate
      const simResult = await simulateAndSave(refinedId, refinedExpr, env);
      if (!simResult) break;

      const cls = classifyAlpha(simResult);
      if (cls.sharpe > bestSharpe) bestSharpe = cls.sharpe;
      if (cls.fitness > bestFitness) bestFitness = cls.fitness;

      logger.info(
        `  → Iter ${iter} ${cls.classification.toUpperCase()}: sharpe=${cls.sharpe.toFixed(3)}, fitness=${cls.fitness.toFixed(3)}`,
      );

      if (cls.classification === "submit") {
        if (autoSubmit) {
          submitted = await trySubmit(refinedId, String(simResult.id));
        }
        break; // success — stop refining
      }

      if (cls.classification === "discard") {
        logger.info("  Refinement degraded — stopping");
        break;
      }

      // Continue refining
      currentExpr = refinedExpr;
      currentResult = simResult;
      currentFeedback = cls.feedback;
      parentId = refinedId;
    } catch (err) {
      scheduler.reportError(provider.id);
      logger.error(`  Refine error: ${err instanceof Error ? err.message : String(err)}`);
      break;
    }
  }

  return { submitted, bestSharpe, bestFitness };
}
