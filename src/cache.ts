type Loaded<T> = { value: T; cacheable?: boolean };

/**
 * Tiny in-memory TTL cache with request coalescing: if ten requests ask for the
 * same key while it is loading, only one load runs. Set `cacheable: false` on a
 * result (e.g. a degraded answer) to return it without storing it.
 */
export function memo<T>(maxEntries = 500) {
  const store = new Map<string, { value: T; expires: number }>();
  const inflight = new Map<string, Promise<T>>();

  return async function get(key: string, ttlMs: number, load: () => Promise<Loaded<T>>): Promise<T> {
    const hit = store.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const running = inflight.get(key);
    if (running) return running;

    const promise = (async () => {
      const { value, cacheable = true } = await load();
      if (cacheable) {
        if (store.size >= maxEntries) store.delete(store.keys().next().value as string);
        store.set(key, { value, expires: Date.now() + ttlMs });
      }
      return value;
    })().finally(() => inflight.delete(key));

    inflight.set(key, promise);
    return promise;
  };
}
