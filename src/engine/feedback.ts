import {
  SUBMIT_THRESHOLDS,
  REFINE_THRESHOLDS,
  DISCARD_THRESHOLDS,
} from "../brain/constants.ts";
import type { AlphaResult } from "../brain/types.ts";

export type AlphaClassification = "submit" | "refine" | "discard";

export interface ClassificationResult {
  classification: AlphaClassification;
  sharpe: number;
  fitness: number;
  turnover: number;
  feedback: string;
}

/**
 * Extract numeric metrics from an AlphaResult.
 */
function extractMetrics(result: AlphaResult) {
  const is = result.is ?? {};
  return {
    sharpe: is.sharpe ?? 0,
    fitness: is.fitness ?? 0,
    turnover: is.turnover ?? 0,
    returns: is.returns ?? 0,
    drawdown: is.drawdown ?? 0,
    margin: is.margin ?? 0,
    longCount: is.longCount ?? 0,
    shortCount: is.shortCount ?? 0,
  };
}

/**
 * Classify an alpha result into: submit, refine, or discard.
 * Also generates feedback text for refinement prompts.
 */
export function classifyAlpha(result: AlphaResult): ClassificationResult {
  const m = extractMetrics(result);

  // Check if submittable
  if (
    m.sharpe >= SUBMIT_THRESHOLDS.minSharpe &&
    m.fitness >= SUBMIT_THRESHOLDS.minFitness &&
    m.turnover <= SUBMIT_THRESHOLDS.maxTurnover
  ) {
    return {
      classification: "submit",
      ...m,
      feedback: "Alpha meets submission thresholds!",
    };
  }

  // Check if worth refining
  if (
    m.sharpe >= REFINE_THRESHOLDS.minSharpe &&
    m.fitness >= REFINE_THRESHOLDS.minFitness
  ) {
    const feedback = buildRefinementFeedback(m);
    return { classification: "refine", ...m, feedback };
  }

  // Discard — too weak
  return {
    classification: "discard",
    ...m,
    feedback: `Alpha too weak: sharpe=${m.sharpe.toFixed(3)}, fitness=${m.fitness.toFixed(3)}`,
  };
}

function buildRefinementFeedback(m: ReturnType<typeof extractMetrics>): string {
  const tips: string[] = [];

  if (m.sharpe < SUBMIT_THRESHOLDS.minSharpe) {
    tips.push(
      `Sharpe (${m.sharpe.toFixed(3)}) is below ${SUBMIT_THRESHOLDS.minSharpe}. Try blending with an uncorrelated signal or adjusting lookback windows.`,
    );
  }

  if (m.fitness < SUBMIT_THRESHOLDS.minFitness) {
    tips.push(
      `Fitness (${m.fitness.toFixed(3)}) is below ${SUBMIT_THRESHOLDS.minFitness}. Consider adding group neutralization or smoothing with ts_decay_linear.`,
    );
  }

  if (m.turnover > SUBMIT_THRESHOLDS.maxTurnover) {
    tips.push(
      `Turnover (${m.turnover.toFixed(3)}) is too high (max ${SUBMIT_THRESHOLDS.maxTurnover}). Increase decay, use ts_decay_linear, or increase lookback windows.`,
    );
  }

  if (m.drawdown < -0.2) {
    tips.push(
      `Drawdown (${m.drawdown.toFixed(3)}) is steep. Consider truncating outliers with truncate() or clipping tails.`,
    );
  }

  return tips.join("\n");
}

/**
 * Build full metrics object for refine prompt.
 */
export function buildRefineMetrics(result: AlphaResult) {
  const m = extractMetrics(result);
  return {
    sharpe: m.sharpe,
    fitness: m.fitness,
    turnover: m.turnover,
    returns: m.returns,
    drawdown: m.drawdown,
  };
}
