export const DEFAULT_WEBHOOK_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Pluggable distributed idempotency store used to prevent duplicate processing
 * of replayed or retried inbound webhook deliveries.
 */
export interface WebhookIdempotencyStore {
  /**
   * Attempts to claim a delivery ID for `ttlMs`.
   * Returns `true` if newly claimed (first delivery), or `false` if already seen.
   */
  claim(deliveryId: string, ttlMs: number): Promise<boolean> | boolean;
  /** Releases a previously claimed delivery ID (e.g., if downstream handler throws and should retry). */
  release?(deliveryId: string): Promise<void> | void;
}

export interface MemoryWebhookIdempotencyStoreOptions {
  /** Maximum retained delivery IDs to prevent unbounded memory growth (default: 10_000). */
  readonly maxEntries?: number;
  /** Optional injectable clock (default: `Date.now`). */
  readonly now?: () => number;
}

export interface MemoryWebhookIdempotencyStore extends WebhookIdempotencyStore {
  size(): number;
  clear(): void;
}

export function createMemoryWebhookIdempotencyStore(
  options: MemoryWebhookIdempotencyStoreOptions = {},
): MemoryWebhookIdempotencyStore {
  const maxEntries = Math.max(1, options.maxEntries ?? 10_000);
  const now = options.now ?? Date.now;
  const seen = new Map<string, number>();

  function sweepExpired(ts: number): void {
    for (const [id, expiresAt] of seen) {
      if (expiresAt <= ts) {
        seen.delete(id);
      }
    }
  }

  return {
    claim(deliveryId: string, ttlMs: number): boolean {
      const ts = now();
      const existing = seen.get(deliveryId);
      if (existing !== undefined && existing > ts) {
        return false;
      }
      if (seen.size >= maxEntries) {
        sweepExpired(ts);
        if (seen.size >= maxEntries) {
          const oldest = seen.keys().next().value;
          if (oldest !== undefined) {
            seen.delete(oldest);
          }
        }
      }
      seen.set(deliveryId, ts + Math.max(1, ttlMs));
      return true;
    },
    release(deliveryId: string): void {
      seen.delete(deliveryId);
    },
    size(): number {
      sweepExpired(now());
      return seen.size;
    },
    clear(): void {
      seen.clear();
    },
  };
}
