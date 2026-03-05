import { getProviderUsageToday } from "../db/alphas.ts";
import { logger } from "../logger.ts";
import { LARGE_MODEL_PROVIDERS, getAvailableProviders, type LLMProvider } from "./providers.ts";

// Cooldown durations for consecutive errors: 30s → 60s → 5min
const COOLDOWN_MS = [30_000, 60_000, 5 * 60_000] as const;

// Skip key if it's used more than 80% of its daily limit
const DAILY_USAGE_THRESHOLD = 0.8;

interface KeyState {
  errorCount: number;
  cooldownUntil: number;
}

export class RoundRobinScheduler {
  private readonly state = new Map<string, KeyState>();

  private getState(id: string): KeyState {
    if (!this.state.has(id)) {
      this.state.set(id, { errorCount: 0, cooldownUntil: 0 });
    }
    return this.state.get(id)!;
  }

  /** Reset error count after a successful call. */
  reportSuccess(keyId: string): void {
    const s = this.getState(keyId);
    s.errorCount = 0;
    s.cooldownUntil = 0;
  }

  /** Increment error count and apply exponential backoff cooldown. */
  reportError(keyId: string): void {
    const s = this.getState(keyId);
    s.errorCount++;
    const idx = Math.min(s.errorCount - 1, COOLDOWN_MS.length - 1);
    const cooldownMs = COOLDOWN_MS[idx] ?? COOLDOWN_MS[COOLDOWN_MS.length - 1]!;
    s.cooldownUntil = Date.now() + cooldownMs;
    logger.warn(
      `Key ${keyId} cooling down for ${cooldownMs / 1000}s (error #${s.errorCount})`,
    );
  }

  /**
   * Pick the best available provider key.
   *
   * Strategy: exhaust all keys of highest-priority provider first,
   * then fall back to next provider. Within same provider, rotate keys.
   *
   * @param isRefinement - if true, prefers 70B models for better refinement quality
   */
  getNextProvider(isRefinement = false): LLMProvider | null {
    const allKeys = getAvailableProviders();
    const now = Date.now();

    // Filter to available keys (not in cooldown, not over daily limit)
    const available = allKeys.filter((p) => {
      const s = this.getState(p.id);

      if (s.cooldownUntil > now) {
        logger.debug(
          `Key ${p.id}: in cooldown for ${Math.ceil((s.cooldownUntil - now) / 1000)}s more`,
        );
        return false;
      }

      const usageToday = getProviderUsageToday(p.id);
      if (usageToday >= p.maxRPD * DAILY_USAGE_THRESHOLD) {
        logger.debug(`Key ${p.id}: daily usage ${usageToday}/${p.maxRPD} (≥80%)`);
        return false;
      }

      return true;
    });

    if (available.length === 0) return null;

    // Group by providerId, maintaining order (highest priority first)
    const byProvider = new Map<string, LLMProvider[]>();
    for (const p of available) {
      const list = byProvider.get(p.providerId) ?? [];
      list.push(p);
      byProvider.set(p.providerId, list);
    }

    // For refinement: prefer 70B providers
    if (isRefinement) {
      for (const [providerId, keys] of byProvider) {
        if (LARGE_MODEL_PROVIDERS.has(providerId) && keys.length > 0) {
          return this.pickLeastUsedKey(keys);
        }
      }
    }

    // Default: pick from highest-priority provider that has available keys
    // byProvider iteration order follows insertion order = priority desc from getAvailableProviders()
    for (const [, keys] of byProvider) {
      if (keys.length > 0) {
        return this.pickLeastUsedKey(keys);
      }
    }

    return null;
  }

  /** Among keys of the same provider, pick the one with least usage today. */
  private pickLeastUsedKey(keys: LLMProvider[]): LLMProvider {
    let best = keys[0]!;
    let bestUsage = getProviderUsageToday(best.id);

    for (let i = 1; i < keys.length; i++) {
      const k = keys[i]!;
      const usage = getProviderUsageToday(k.id);
      if (usage < bestUsage) {
        best = k;
        bestUsage = usage;
      }
    }

    return best;
  }
}
