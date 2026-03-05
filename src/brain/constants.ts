// WQ BRAIN API
export const WQ_BASE_URL = "https://api.worldquantbrain.com";

// FASTEXPR operators — comprehensive list for alpha generation
export const FASTEXPR_OPERATORS = [
  // Time series
  "ts_delay", "ts_delta", "ts_sum", "ts_product", "ts_mean",
  "ts_std_dev", "ts_skewness", "ts_kurtosis",
  "ts_min", "ts_max", "ts_arg_min", "ts_arg_max",
  "ts_rank", "ts_moment", "ts_decay_linear", "ts_decay_exp_window",
  "ts_covariance", "ts_correlation", "ts_regression",
  "ts_zscore", "ts_entropy",
  "ts_returns", "ts_av_diff",
  "ts_count_nans", "ts_median",

  // Cross-sectional
  "rank", "zscore", "group_rank", "group_zscore",
  "group_mean", "group_sum", "group_median",
  "group_neutralize",
  "normalize", "truncate",

  // Math
  "abs", "sign", "log", "sqrt", "power",
  "min", "max", "clamp",
  "fraction", "ceiling", "floor", "round",
  "arc_cos", "arc_sin", "arc_tan",

  // Logical
  "if_else", "is_nan", "nan_mask", "nan_out",
  "less", "greater", "equal",

  // Misc
  "bucket", "trade_when", "pasteurize",
  "left_tail", "right_tail", "tail",
  "sigmoid", "scale",
] as const;

// Common data fields for alpha generation
export const DATA_FIELDS = {
  // Price & Volume
  price: ["open", "high", "low", "close", "vwap", "adv20", "adv60", "adv120", "volume", "cap"],

  // Fundamental
  fundamental: [
    "sales", "earnings", "cashflow", "book_value",
    "assets", "debt", "equity", "revenue",
    "ebitda", "net_income", "operating_income",
    "enterprise_value", "market_cap",
    "sales_growth", "earnings_growth",
    "pe_ratio", "pb_ratio", "ps_ratio",
    "dividend_yield", "roe", "roa", "roic",
    "current_ratio", "debt_to_equity",
  ],

  // Analyst
  analyst: [
    "analyst_rating", "target_price",
    "estimate_eps", "estimate_revenue",
    "recommendation_mean",
  ],

  // Technical (derived)
  technical: ["returns", "sharesout", "split_factor"],
} as const;

// Strategies for alpha generation
export const STRATEGY_HINTS = [
  "mean_reversion",
  "momentum",
  "value",
  "volatility",
  "quality",
  "composite",
  "volume_price",
  "fundamental_momentum",
  "earnings_surprise",
  "liquidity",
] as const;

export type StrategyHint = (typeof STRATEGY_HINTS)[number];

// Simulation defaults
export const SIM_DEFAULTS = {
  instrumentType: "EQUITY",
  region: "USA",
  universe: "TOP3000",
  delay: 1,
  decay: 6,
  neutralization: "SUBINDUSTRY",
  truncation: 0.08,
  pasteurization: "ON",
  unitHandling: "VERIFY",
  nanHandling: "OFF",
  language: "FASTEXPR",
  visualization: false,
} as const;

// Thresholds
export const SUBMIT_THRESHOLDS = {
  minSharpe: 1.25,
  minFitness: 1.0,
  maxTurnover: 0.7,
} as const;

export const REFINE_THRESHOLDS = {
  minSharpe: 0.5,
  minFitness: 0.4,
} as const;

export const DISCARD_THRESHOLDS = {
  maxSharpe: 0.5,
  maxFitness: 0.2,
} as const;

export const MAX_REFINE_ITERATIONS = 5;

// Polling
export const POLL_INTERVAL_MS = 5_000;
export const POLL_MAX_WAIT_MS = 10 * 60_000; // 10 minutes
