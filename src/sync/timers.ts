/** When each background job of this instance runs next, for /health. */
export const timers: Record<string, { everyMinutes: number; nextRunAt: string }> = {};

export function every(name: string, run: () => unknown, ms: number): void {
  const mark = () => (timers[name] = { everyMinutes: ms / 60_000, nextRunAt: new Date(Date.now() + ms).toISOString() });
  mark();
  setInterval(() => {
    mark();
    void run();
  }, ms);
}
