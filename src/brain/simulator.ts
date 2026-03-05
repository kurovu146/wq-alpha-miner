import { logger } from "../logger.ts";
import { POLL_INTERVAL_MS, POLL_MAX_WAIT_MS, SIM_DEFAULTS } from "./constants.ts";
import { AlphaResultSchema, SimulationStatusSchema } from "./types.ts";
import type { AlphaResult, SimulationSettings } from "./types.ts";
import { getBrainClient } from "./client.ts";

/**
 * Submit an alpha expression for simulation and wait for the result.
 * Returns the full AlphaResult (metrics + checks) once simulation is done.
 */
export async function simulateAlpha(
  expression: string,
  settings?: Partial<SimulationSettings>,
): Promise<AlphaResult> {
  const client = getBrainClient();
  const simSettings = { ...SIM_DEFAULTS, ...settings };

  logger.info(`Simulating: ${expression.slice(0, 80)}${expression.length > 80 ? "..." : ""}`);

  const { status, headers } = await client.request("POST", "/simulations", {
    type: "REGULAR",
    settings: simSettings,
    regular: expression,
  });

  if (status !== 201 && status !== 202) {
    throw new Error(`Failed to start simulation: HTTP ${status}`);
  }

  // Simulation ID is in the Location header path: /simulations/{id}
  const location = headers.get("Location");
  if (!location) {
    throw new Error("No Location header in simulation response");
  }
  const simId = location.split("/").filter(Boolean).pop();
  if (!simId) {
    throw new Error(`Cannot parse simulation ID from Location: ${location}`);
  }

  logger.info(`Simulation started: ${simId}`);

  // Poll until done or timeout
  const deadline = Date.now() + POLL_MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);

    const { data: raw } = await client.request("GET", `/simulations/${simId}`);
    const parsed = SimulationStatusSchema.safeParse(raw);
    if (!parsed.success) {
      logger.warn("Unexpected simulation status response, retrying...");
      continue;
    }

    const { status: simSt, alpha, error, message, progress } = parsed.data;

    if (progress?.is !== undefined) {
      logger.debug(`Progress: ${progress.is}%`);
    }

    if (simSt === "DONE" && alpha != null) {
      const alphaId = String(alpha);
      logger.info(`Simulation done → alpha ${alphaId}`);
      return fetchAlpha(alphaId);
    }

    if (simSt === "ERROR") {
      throw new Error(`Simulation error: ${error ?? message ?? "unknown"}`);
    }

    logger.debug(`Simulation status: ${simSt ?? "pending"}`);
  }

  throw new Error(`Simulation timed out after ${POLL_MAX_WAIT_MS / 1000}s (id: ${simId})`);
}

async function fetchAlpha(alphaId: string): Promise<AlphaResult> {
  const { data } = await getBrainClient().request("GET", `/alphas/${alphaId}`);
  const result = AlphaResultSchema.safeParse(data);
  if (!result.success) {
    logger.warn(`Unexpected /alphas/${alphaId} response, using raw data`);
    // Coerce into AlphaResult shape so callers can safely access .id
    return { id: alphaId, ...(data as object) } as AlphaResult;
  }
  return result.data;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
