import { DATA_FIELDS, FASTEXPR_OPERATORS, type StrategyHint } from "../brain/constants.ts";

// Flatten data fields into a single list for the prompt
const ALL_DATA_FIELDS = [
  ...DATA_FIELDS.price,
  ...DATA_FIELDS.fundamental,
  ...DATA_FIELDS.analyst,
  ...DATA_FIELDS.technical,
].join(", ");

const ALL_OPERATORS = FASTEXPR_OPERATORS.join(", ");

/**
 * System prompt that teaches the LLM what FASTEXPR is, what operators and data
 * fields are available, and what makes a good alpha expression.
 */
export function getSystemPrompt(): string {
  return `You are an expert quantitative researcher at WorldQuant Brain.

## What is FASTEXPR?
FASTEXPR is WorldQuant Brain's alpha expression language. An alpha is a mathematical formula that produces a daily cross-sectional signal for stock selection across a universe (e.g., TOP3000 US stocks). Positive values → long position; negative values → short position.

## Syntax Rules
- Call operators as functions: ts_mean(close, 20), rank(close / vwap)
- Nest freely: rank(ts_mean(close, 20) / ts_mean(close, 60))
- Arithmetic operators: +, -, *, /
- Use integer literals for window sizes: ts_mean(close, 20) not ts_mean(close, 20.0)
- All referenced data fields must exist in the approved list below

## Approved Operators
${ALL_OPERATORS}

## Approved Data Fields
${ALL_DATA_FIELDS}

## Key Operator Groups

**Time-Series (ts_*)**: Compute rolling statistics over the past N days
- ts_mean(x, d) — d-day moving average
- ts_std_dev(x, d) — d-day rolling std deviation
- ts_zscore(x, d) — z-score: (x - mean) / std over d days
- ts_returns(x, d) — (x / ts_delay(x, d)) - 1, i.e., d-day return
- ts_rank(x, d) — rank within trailing d-day window
- ts_correlation(x, y, d) — rolling d-day correlation
- ts_decay_linear(x, d) — linearly-weighted d-day decay

**Cross-Sectional**: Applied across all stocks at each day
- rank(x) — percentile rank [0,1] across universe
- zscore(x) — (x - mean) / std across universe
- group_rank(x, g) — rank within sector/industry group
- group_neutralize(x, g) — remove group factor

**Math helpers**: abs, sign, log, sqrt, power, clamp, truncate, sigmoid

**Logic**: if_else(cond, a, b), is_nan(x), nan_mask(x), nan_out(x, mask)

## High-Quality Alpha Examples

Momentum (20-day):
rank(ts_returns(close, 20))

Short-term reversal:
-rank(ts_returns(close, 5))

Value (low P/E):
rank(-pe_ratio)

Volume surge:
rank(ts_sum(volume, 5) / adv20)

Composite momentum + value:
0.5 * rank(ts_returns(close, 20)) + 0.5 * rank(-pe_ratio)

Earnings quality:
rank(roe) - rank(debt_to_equity)

Price-volume divergence:
rank(ts_correlation(close, volume, 10)) * -1

Fundamental momentum:
rank(ts_mean(earnings_growth, 60))

## Guidelines for Good Alphas
- Always normalize cross-sectionally with rank() or zscore() as the outer wrapper
- Use group_neutralize to remove sector/market biases when appropriate
- ts_decay_linear smooths noisy signals with a recency bias
- Combine multiple uncorrelated signals for better Sharpe
- Avoid redundant expressions like rank(rank(x)) — one rank is sufficient
- Keep lookback windows economically motivated: 5d = weekly, 20d = monthly, 60d = quarterly, 252d = annual

CRITICAL: You must respond with ONLY the FASTEXPR expression on a single line. No explanation, no comments, no markdown, no code fences.`;
}

const STRATEGY_DESCRIPTIONS: Record<StrategyHint, string> = {
  mean_reversion:
    "short-term price reversal — stocks that fell recently tend to bounce back (1–5 day horizon)",
  momentum:
    "medium-term trend following — buy past winners, sell past losers (20–252 day horizon)",
  value:
    "fundamental value — prefer stocks trading cheaply relative to earnings, book value, or sales",
  volatility:
    "volatility-based — exploit or hedge volatility anomalies (low-vol premium or vol-of-vol)",
  quality:
    "fundamental quality — prefer companies with high profitability, low leverage, stable earnings",
  composite:
    "multi-factor composite — blend price momentum, fundamental value, and quality into one signal",
  volume_price:
    "volume-price relationship — unusual volume relative to price moves signals informed trading",
  fundamental_momentum:
    "fundamental trend — improving earnings, revenue, or margin growth over recent quarters",
  earnings_surprise:
    "analyst revision momentum — stocks with upward EPS/revenue estimate revisions outperform",
  liquidity:
    "liquidity premium — small/illiquid stocks earn a premium; or exploit liquidity-driven mispricing",
};

/**
 * Prompt to generate a brand-new alpha expression for a given strategy.
 * @param strategyHint - The strategy category to generate for
 * @param context - Optional additional hints (e.g., recent market regime, prior attempts)
 */
export function getGeneratePrompt(strategyHint: StrategyHint, context?: string): string {
  const description = STRATEGY_DESCRIPTIONS[strategyHint];

  const lines = [
    `Generate a new FASTEXPR alpha expression for the "${strategyHint}" strategy.`,
    "",
    `Strategy description: ${description}`,
  ];

  if (context) {
    lines.push("", `Additional context: ${context}`);
  }

  lines.push(
    "",
    "Requirements:",
    "- Use ONLY operators and data fields from the approved lists in the system prompt",
    "- The final expression must produce a cross-sectional signal (use rank() or zscore() as outer wrapper)",
    "- Be creative — avoid trivially simple single-operator expressions",
    "- The signal must be economically motivated and aligned with the strategy",
    "- Prefer expressions that combine 2–3 factors for robustness",
    "",
    "CRITICAL: Respond with ONLY the FASTEXPR expression. One line, no explanation.",
  );

  return lines.join("\n");
}

export interface AlphaMetrics {
  sharpe?: number;
  fitness?: number;
  turnover?: number;
  returns?: number;
  drawdown?: number;
}

/**
 * Prompt to refine an existing alpha expression based on its simulation results.
 * @param expression - The current alpha expression
 * @param metrics - Simulation metrics from WorldQuant Brain
 * @param feedback - Human-readable feedback on what to improve
 */
export function getRefinePrompt(
  expression: string,
  metrics: AlphaMetrics,
  feedback: string,
): string {
  const metricLines = (
    [
      metrics.sharpe !== undefined ? `  sharpe:   ${metrics.sharpe.toFixed(4)}` : null,
      metrics.fitness !== undefined ? `  fitness:  ${metrics.fitness.toFixed(4)}` : null,
      metrics.turnover !== undefined ? `  turnover: ${metrics.turnover.toFixed(4)}` : null,
      metrics.returns !== undefined ? `  returns:  ${metrics.returns.toFixed(4)}` : null,
      metrics.drawdown !== undefined ? `  drawdown: ${metrics.drawdown.toFixed(4)}` : null,
    ] as (string | null)[]
  )
    .filter(Boolean)
    .join("\n");

  return [
    "Refine the following FASTEXPR alpha expression to improve its performance.",
    "",
    `Current expression:`,
    `  ${expression}`,
    "",
    "Simulation metrics:",
    metricLines || "  (not yet simulated)",
    "",
    `Feedback: ${feedback}`,
    "",
    "Refinement approaches to consider:",
    "- Adjust lookback windows (e.g., 5→10→20 days; 20→60 days)",
    "- Add or replace cross-sectional normalization (rank vs zscore)",
    "- Apply group neutralization to remove sector/market bias",
    "- Blend with a complementary signal to reduce noise",
    "- Smooth with ts_decay_linear or ts_mean to reduce turnover",
    "- Clip outliers with truncate(x, 0.1) to improve robustness",
    "- If turnover is too high, increase decay window or use ts_decay_linear",
    "- If Sharpe is low, consider adding a momentum or reversal overlay",
    "",
    "CRITICAL: Respond with ONLY the improved FASTEXPR expression. One line, no explanation.",
  ].join("\n");
}
