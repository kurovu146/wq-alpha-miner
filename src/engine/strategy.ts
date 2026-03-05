import { STRATEGY_HINTS, type StrategyHint } from "../brain/constants.ts";
import { getTopAlphasByStrategy } from "../db/alphas.ts";

/**
 * Round-robin strategy rotation. Cycles through all strategy hints,
 * weighted toward strategies that have produced better results.
 */
export class StrategyRotator {
  private index = 0;
  private readonly strategies: StrategyHint[];

  constructor(preferred?: StrategyHint) {
    if (preferred) {
      this.strategies = [preferred];
    } else {
      this.strategies = [...STRATEGY_HINTS];
    }
  }

  /** Get next strategy hint to use for alpha generation. */
  next(): StrategyHint {
    const strategy = this.strategies[this.index % this.strategies.length]!;
    this.index++;
    return strategy;
  }

  /** Reset rotation index. */
  reset(): void {
    this.index = 0;
  }
}

/**
 * Build context string from top-performing alphas for a given strategy.
 * Used as additional context when generating new alphas.
 */
export function getStrategyContext(strategy: StrategyHint): string | undefined {
  const topAlphas = getTopAlphasByStrategy(strategy, 3);
  if (topAlphas.length === 0) return undefined;

  const lines = topAlphas.map(
    (a) =>
      `- ${a.expression} (sharpe=${a.sharpe?.toFixed(2) ?? "?"}, fitness=${a.fitness?.toFixed(2) ?? "?"})`,
  );

  return `Top performing "${strategy}" alphas so far:\n${lines.join("\n")}\nGenerate something different but equally strong.`;
}
