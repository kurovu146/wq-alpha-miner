import { logger } from "../logger.ts";
import { POLL_INTERVAL_MS, POLL_MAX_WAIT_MS } from "./constants.ts";
import { AlphaResultSchema } from "./types.ts";
import { getBrainClient } from "./client.ts";

export interface SubmitResult {
  alphaId: string;
  success: boolean;
  /** Final status string from the API or a local descriptor */
  status: string;
  message?: string;
}

/**
 * Check whether an alpha passes all required checks and is eligible for submission.
 * Returns false if any check has result "FAIL", or if checks are not yet available.
 */
export async function checkAlphaSubmittable(alphaId: string): Promise<boolean> {
  const { data } = await getBrainClient().request("GET", `/alphas/${alphaId}`);
  const result = AlphaResultSchema.safeParse(data);
  if (!result.success) {
    logger.warn(`Cannot parse alpha ${alphaId} response for submittability check`);
    return false;
  }

  const { checks } = result.data;
  if (!checks || checks.length === 0) {
    // Alpha hasn't been evaluated yet
    return false;
  }

  return checks.every((c) => c.result !== "FAIL");
}

/**
 * Submit an alpha to WQ BRAIN.
 * Handles both synchronous (200/201) and asynchronous (202) submit flows.
 */
export async function submitAlpha(alphaId: string): Promise<SubmitResult> {
  const client = getBrainClient();
  logger.info(`Submitting alpha ${alphaId}...`);

  const { status, data } = await client.request("POST", `/alphas/${alphaId}/submit`);

  if (status === 200 || status === 201) {
    logger.success(`Alpha ${alphaId} submitted`);
    return { alphaId, success: true, status: "SUBMITTED" };
  }

  if (status === 202) {
    // Async submit — poll until confirmed
    return pollSubmitStatus(alphaId);
  }

  const errMsg = (data as { message?: string }).message ?? `HTTP ${status}`;
  logger.error(`Submit failed for alpha ${alphaId}: ${errMsg}`);
  return { alphaId, success: false, status: "FAILED", message: errMsg };
}

async function pollSubmitStatus(alphaId: string): Promise<SubmitResult> {
  const client = getBrainClient();
  logger.info(`Polling submit status for alpha ${alphaId}...`);

  const deadline = Date.now() + POLL_MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL_MS);

    const { data } = await client.request("GET", `/alphas/${alphaId}`);
    const parsed = AlphaResultSchema.safeParse(data);
    if (!parsed.success) {
      logger.warn(`Unexpected response while polling submit status for ${alphaId}`);
      continue;
    }

    // WQ BRAIN may surface submit outcome via a top-level status field
    const raw = data as Record<string, unknown>;
    const submitStatus = (raw["submitStatus"] ?? raw["status"]) as string | undefined;

    if (submitStatus === "SUBMITTED" || submitStatus === "DONE") {
      logger.success(`Alpha ${alphaId} submit confirmed`);
      return { alphaId, success: true, status: "SUBMITTED" };
    }

    if (submitStatus === "ERROR" || submitStatus === "FAILED") {
      const msg = (raw["message"] ?? raw["error"]) as string | undefined;
      logger.error(`Alpha ${alphaId} submit failed: ${msg ?? submitStatus}`);
      return { alphaId, success: false, status: "FAILED", message: msg ?? submitStatus };
    }

    logger.debug(`Submit status for ${alphaId}: ${submitStatus ?? "pending"}`);
  }

  // Timeout: submit was accepted (202) but we couldn't confirm completion
  logger.warn(`Submit polling timed out for alpha ${alphaId} — assuming pending`);
  return {
    alphaId,
    success: true,
    status: "PENDING",
    message: "Submit accepted but confirmation timed out",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
