export interface FixedWindowRateLimiter {
  /** Counts one attempt for the key and reports whether it is within the limit. */
  tryConsume(key: string): boolean;
}

export function createFixedWindowRateLimiter(options: {
  limit: number;
  windowMs: number;
  now?: () => number;
}): FixedWindowRateLimiter {
  const { limit, windowMs, now = () => Date.now() } = options;
  const windows = new Map<string, { startedAt: number; count: number }>();

  return {
    tryConsume(key) {
      const currentTime = now();
      const window = windows.get(key);
      if (!window || currentTime - window.startedAt >= windowMs) {
        if (windows.size > 10_000) {
          for (const [staleKey, stale] of windows) {
            if (currentTime - stale.startedAt >= windowMs) windows.delete(staleKey);
          }
        }
        windows.set(key, { startedAt: currentTime, count: 1 });
        return limit >= 1;
      }
      window.count += 1;
      return window.count <= limit;
    },
  };
}

/**
 * Keeps at most one live voice stream per account: a newer connection for the same user
 * takes over and the older one is asked to stand down.
 */
export interface ActiveStreamRegistry {
  /** Registers the stream; returns a release function to call when it ends. */
  claim(userId: string, evict: () => void): () => void;
}

export function createActiveStreamRegistry(): ActiveStreamRegistry {
  const active = new Map<string, { evict: () => void }>();

  return {
    claim(userId, evict) {
      const previous = active.get(userId);
      const entry = { evict };
      active.set(userId, entry);
      previous?.evict();
      return () => {
        if (active.get(userId) === entry) {
          active.delete(userId);
        }
      };
    },
  };
}

export interface GatewayGuardrails {
  streams: ActiveStreamRegistry;
  /** Limits how many sessions one device may start anonymously per window. */
  anonymousSessionStarts: FixedWindowRateLimiter;
}

export function createDefaultGuardrails(
  env: NodeJS.ProcessEnv = process.env,
): GatewayGuardrails {
  const perHour = Number(env.ANON_SESSION_STARTS_PER_HOUR);
  return {
    streams: createActiveStreamRegistry(),
    anonymousSessionStarts: createFixedWindowRateLimiter({
      limit: Number.isFinite(perHour) && perHour > 0 ? perHour : 30,
      windowMs: 60 * 60_000,
    }),
  };
}
