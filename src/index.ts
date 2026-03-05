import { logger } from "./logger.ts";
import { getEnv } from "./config.ts";
import { getDb, closeDb } from "./db/connection.ts";
import {
  getAlphaStats,
  getAlphaHistory,
  getSubmittableAlphas,
  getAlphaById,
  getProviderStats,
  updateAlphaSubmit,
} from "./db/alphas.ts";
import { getBrainClient } from "./brain/client.ts";
import { submitAlpha, checkAlphaSubmittable } from "./brain/submitter.ts";
import { getAvailableProviders } from "./llm/providers.ts";
import { runMiningPipeline, abortMining } from "./engine/pipeline.ts";
import type { StrategyHint } from "./brain/constants.ts";
import { STRATEGY_HINTS } from "./brain/constants.ts";

// Parse CLI args
const args = process.argv.slice(2);
const command = args[0] ?? "help";

function getFlag(name: string): boolean {
  return args.includes(`--${name}`);
}

function getOption(name: string): string | undefined {
  const idx = args.indexOf(`--${name}`);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

// Graceful shutdown
function setupShutdown(): void {
  const handler = () => {
    logger.info("\nShutting down...");
    abortMining();
    setTimeout(() => {
      closeDb();
      process.exit(0);
    }, 1000);
  };
  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
}

async function main(): Promise<void> {
  setupShutdown();

  // Init DB eagerly so schema is ready
  getDb();

  switch (command) {
    case "mine":
      await cmdMine();
      break;
    case "status":
      cmdStatus();
      break;
    case "history":
      cmdHistory();
      break;
    case "submit":
      await cmdSubmit();
      break;
    case "providers":
      cmdProviders();
      break;
    case "auth":
      await cmdAuth();
      break;
    case "help":
    default:
      cmdHelp();
      break;
  }

  closeDb();
}

// ─── Commands ──────────────────────────────────────

async function cmdMine(): Promise<void> {
  getEnv(); // validate env early

  const rounds = parseInt(getOption("rounds") ?? String(getEnv().MINE_ROUNDS));
  const batch = parseInt(getOption("batch") ?? String(getEnv().MINE_BATCH));
  const continuous = getFlag("continuous");
  const strategyOpt = getOption("strategy");
  const noSubmit = getFlag("no-submit");

  let strategy: StrategyHint | undefined;
  if (strategyOpt) {
    if (!STRATEGY_HINTS.includes(strategyOpt as StrategyHint)) {
      logger.error(`Unknown strategy: ${strategyOpt}`);
      logger.info(`Available: ${STRATEGY_HINTS.join(", ")}`);
      process.exit(1);
    }
    strategy = strategyOpt as StrategyHint;
  }

  await runMiningPipeline({
    rounds,
    batch,
    continuous,
    strategy,
    autoSubmit: !noSubmit,
  });
}

function cmdStatus(): void {
  const stats = getAlphaStats();

  console.log("\n╔══════════════════════════════════╗");
  console.log("║       WQ Alpha Miner Status      ║");
  console.log("╠══════════════════════════════════╣");
  console.log(`║  Total alphas:      ${pad(stats.total)}  ║`);
  console.log(`║  Simulated:         ${pad(stats.simulated)}  ║`);
  console.log(`║  Submittable:       ${pad(stats.submittable)}  ║`);
  console.log(`║  Submitted:         ${pad(stats.submitted)}  ║`);
  console.log(`║  Failed/Error:      ${pad(stats.failed)}  ║`);
  console.log("╠══════════════════════════════════╣");
  console.log(`║  Avg Sharpe:    ${padF(stats.avgSharpe)}  ║`);
  console.log(`║  Best Sharpe:   ${padF(stats.bestSharpe)}  ║`);
  console.log(`║  Avg Fitness:   ${padF(stats.avgFitness)}  ║`);
  console.log(`║  Best Fitness:  ${padF(stats.bestFitness)}  ║`);
  console.log("╚══════════════════════════════════╝\n");

  // Provider stats
  const provStats = getProviderStats();
  if (provStats.length > 0) {
    console.log("Provider Usage:");
    console.log("─".repeat(60));
    console.log(
      "  Provider       Model                     Today   Total   Rate",
    );
    console.log("─".repeat(60));
    for (const p of provStats) {
      console.log(
        `  ${p.provider.padEnd(14)} ${p.model.padEnd(25)} ${String(p.todayCalls).padStart(5)}   ${String(p.totalCalls).padStart(5)}   ${p.successRate}%`,
      );
    }
    console.log("");
  }
}

function cmdHistory(): void {
  const submittableOnly = getFlag("submittable");
  const limit = parseInt(getOption("limit") ?? "20");
  const sortBy = (getOption("sort") ?? "fitness") as "fitness" | "sharpe" | "created_at";

  const alphas = getAlphaHistory({ limit, submittableOnly, sortBy });

  if (alphas.length === 0) {
    console.log("No alphas found.");
    return;
  }

  console.log(
    `\n  ${"ID".padStart(4)}  ${"Sharpe".padStart(7)}  ${"Fitness".padStart(7)}  ${"Turn".padStart(6)}  ${"Status".padEnd(10)}  Expression`,
  );
  console.log("─".repeat(90));

  for (const a of alphas) {
    const sharpe = a.sharpe != null ? a.sharpe.toFixed(3) : "  —  ";
    const fitness = a.fitness != null ? a.fitness.toFixed(3) : "  —  ";
    const turnover = a.turnover != null ? a.turnover.toFixed(3) : "  — ";
    const status = a.is_submitted
      ? "submitted"
      : a.is_submittable
        ? "✓ ready"
        : a.status;
    const expr = a.expression.length > 50 ? a.expression.slice(0, 47) + "..." : a.expression;

    console.log(
      `  ${String(a.id).padStart(4)}  ${sharpe.padStart(7)}  ${fitness.padStart(7)}  ${turnover.padStart(6)}  ${status.padEnd(10)}  ${expr}`,
    );
  }
  console.log("");
}

async function cmdSubmit(): Promise<void> {
  getEnv(); // validate env

  const autoMode = getFlag("auto");

  if (autoMode) {
    const submittable = getSubmittableAlphas();
    if (submittable.length === 0) {
      console.log("No submittable alphas found.");
      return;
    }

    logger.info(`Found ${submittable.length} submittable alpha(s)`);
    for (const alpha of submittable) {
      if (!alpha.wq_alpha_id) continue;
      await submitOne(alpha.id, alpha.wq_alpha_id);
    }
    return;
  }

  // Submit specific alpha by DB ID
  const idStr = args[1];
  if (!idStr) {
    console.log("Usage: submit <id> or submit --auto");
    return;
  }

  const id = parseInt(idStr);
  const alpha = getAlphaById(id);
  if (!alpha) {
    logger.error(`Alpha #${id} not found`);
    return;
  }
  if (!alpha.wq_alpha_id) {
    logger.error(`Alpha #${id} has not been simulated yet`);
    return;
  }

  await submitOne(id, alpha.wq_alpha_id);
}

async function submitOne(dbId: number, wqAlphaId: string): Promise<void> {
  try {
    const canSubmit = await checkAlphaSubmittable(wqAlphaId);
    if (!canSubmit) {
      logger.warn(`Alpha #${dbId} (WQ ${wqAlphaId}): checks failed, not submittable`);
      return;
    }

    const result = await submitAlpha(wqAlphaId);
    updateAlphaSubmit(dbId, {
      is_submitted: result.success,
      submit_result: result.message ?? result.status,
      status: result.success ? "submitted" : "failed",
    });

    if (result.success) {
      logger.success(`Alpha #${dbId} submitted!`);
    } else {
      logger.error(`Alpha #${dbId} submit failed: ${result.message}`);
    }
  } catch (err) {
    logger.error(`Submit error for #${dbId}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function cmdProviders(): void {
  const available = getAvailableProviders();
  const provStats = getProviderStats();
  const statsMap = new Map(provStats.map((p) => [p.provider, p]));

  if (available.length === 0) {
    console.log("No LLM providers configured. Add API keys to .env");
    return;
  }

  // Count keys per provider
  const keyCounts = new Map<string, number>();
  for (const p of available) {
    keyCounts.set(p.providerId, (keyCounts.get(p.providerId) ?? 0) + 1);
  }

  console.log(`\n  ${"#".padStart(2)}  ${"Key ID".padEnd(16)} ${"Model".padEnd(30)} ${"RPD".padStart(7)}  ${"Today".padStart(5)}  ${"Pri".padStart(3)}`);
  console.log("─".repeat(80));

  let lastProvider = "";
  for (let i = 0; i < available.length; i++) {
    const p = available[i]!;
    const stats = statsMap.get(p.id);
    const today = stats?.todayCalls ?? 0;
    const pct = ((today / p.maxRPD) * 100).toFixed(0);
    const totalKeys = keyCounts.get(p.providerId) ?? 1;

    // Show separator between different providers
    if (lastProvider && lastProvider !== p.providerId) {
      console.log("  " + "·".repeat(76));
    }
    lastProvider = p.providerId;

    const label = totalKeys > 1 ? p.id : p.providerId;
    console.log(
      `  ${String(i + 1).padStart(2)}  ${label.padEnd(16)} ${p.model.padEnd(30)} ${String(p.maxRPD).padStart(7)}  ${String(today).padStart(5)}  ${String(p.priority).padStart(3)}  (${pct}%)`,
    );
  }

  // Summary
  const totalRPD = available.reduce((sum, p) => sum + p.maxRPD, 0);
  console.log("─".repeat(80));
  console.log(`  Total: ${available.length} keys across ${keyCounts.size} providers, ${totalRPD.toLocaleString()} RPD combined`);
  console.log("");
}

async function cmdAuth(): Promise<void> {
  getEnv(); // validate env
  try {
    const client = getBrainClient();
    await client.authenticate();
    logger.success("Authentication successful!");
  } catch (err) {
    logger.error(`Authentication failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

function cmdHelp(): void {
  console.log(`
WQ Alpha Miner — Automated alpha mining for WorldQuant BRAIN

Usage: bun run src/index.ts <command> [options]

Commands:
  mine                    Start mining alphas
    --rounds <n>          Number of rounds (default: 5)
    --batch <n>           Alphas per round (default: 3)
    --continuous          Run until Ctrl+C
    --strategy <name>     Specific strategy hint
    --no-submit           Don't auto-submit passing alphas

  status                  Show stats dashboard
  history                 List generated alphas
    --submittable         Only show submittable alphas
    --limit <n>           Max results (default: 20)
    --sort <field>        Sort by: fitness, sharpe, created_at

  submit <id>             Submit specific alpha by ID
  submit --auto           Submit all submittable alphas

  providers               Show LLM provider status
  auth                    Test WQ BRAIN authentication
  help                    Show this help

Strategies: ${STRATEGY_HINTS.join(", ")}
`);
}

// ─── Helpers ──────────────────────────────────────

function pad(n: number): string {
  return String(n).padStart(6);
}

function padF(n: number | null): string {
  return (n != null ? n.toFixed(4) : "    —  ").padStart(10);
}

// ─── Run ──────────────────────────────────────────

main().catch((err) => {
  logger.error(`Fatal: ${err instanceof Error ? err.message : String(err)}`);
  closeDb();
  process.exit(1);
});
