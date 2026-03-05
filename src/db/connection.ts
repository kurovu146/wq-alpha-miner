import { Database } from "bun:sqlite";
import { logger } from "../logger.ts";

let _db: Database | null = null;

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS alphas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    expression TEXT NOT NULL,
    strategy_hint TEXT DEFAULT '',
    region TEXT DEFAULT 'USA',
    universe TEXT DEFAULT 'TOP3000',
    delay INTEGER DEFAULT 1,
    decay INTEGER DEFAULT 6,
    neutralization TEXT DEFAULT 'SUBINDUSTRY',
    truncation REAL DEFAULT 0.08,
    -- Backtest results
    wq_alpha_id TEXT,
    sharpe REAL, fitness REAL, turnover REAL,
    returns REAL, drawdown REAL, margin REAL,
    long_count INTEGER, short_count INTEGER,
    checks_json TEXT,
    is_submittable INTEGER DEFAULT 0,
    is_submitted INTEGER DEFAULT 0,
    submit_result TEXT,
    -- Lineage
    parent_id INTEGER REFERENCES alphas(id),
    iteration INTEGER DEFAULT 0,
    -- LLM metadata
    llm_provider TEXT NOT NULL,
    llm_model TEXT NOT NULL,
    llm_reasoning TEXT,
    -- Status: pending | simulating | simulated | submitted | failed | error
    status TEXT DEFAULT 'pending',
    error_message TEXT,
    created_at INTEGER NOT NULL,
    simulated_at INTEGER,
    submitted_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS provider_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    called_at INTEGER NOT NULL,
    tokens_in INTEGER DEFAULT 0,
    tokens_out INTEGER DEFAULT 0,
    success INTEGER DEFAULT 1,
    error_message TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS mining_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    alphas_generated INTEGER DEFAULT 0,
    alphas_submitted INTEGER DEFAULT 0,
    best_sharpe REAL,
    best_fitness REAL,
    status TEXT DEFAULT 'running'
  )`,
  // Indexes
  `CREATE INDEX IF NOT EXISTS idx_alphas_status ON alphas(status)`,
  `CREATE INDEX IF NOT EXISTS idx_alphas_sharpe ON alphas(sharpe DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_alphas_fitness ON alphas(fitness DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_alphas_submittable ON alphas(is_submittable) WHERE is_submittable = 1`,
  `CREATE INDEX IF NOT EXISTS idx_provider_usage_called ON provider_usage(provider, called_at)`,
];

export function getDb(): Database {
  if (!_db) {
    _db = new Database("wq-alpha-miner.db");
    _db.exec("PRAGMA journal_mode = WAL");
    _db.exec("PRAGMA foreign_keys = ON");

    for (const sql of MIGRATIONS) {
      _db.exec(sql);
    }
    logger.debug("SQLite initialized");
  }
  return _db;
}

export function closeDb(): void {
  if (_db) {
    _db.close();
    _db = null;
  }
}
