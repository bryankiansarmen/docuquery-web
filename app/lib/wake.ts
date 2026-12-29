const MIN_WAIT_MS = 10_000;
const MAX_WAIT_MS = 90_000;

let waking: Promise<unknown> | undefined;

/**
 * Wake the API by calling it from the browser. Its host seems to count wake-ups by
 * address, and refuses the web app's server, which shares its address with others.
 * Settles once the API has answered, but takes some seconds in any case. Never rejects.
 */
export function wakeApi(url: string): Promise<unknown> {
  waking ??= Promise.allSettled([
    // The reply cannot be read without CORS, and need not be.
    fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(MAX_WAIT_MS) }),
    new Promise((resolve) => setTimeout(resolve, MIN_WAIT_MS)),
  ]).finally(() => (waking = undefined));
  return waking;
}
