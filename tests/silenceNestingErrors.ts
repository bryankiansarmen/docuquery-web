import { onTestFinished, vi } from "vitest";

/**
 * Silence React's report of the RangeErrors that deeply nested Markdown causes.
 * Anything else logged as an error still reaches the output.
 */
export function silenceNestingErrors() {
  const original = console.error;
  const spy = vi.spyOn(console, "error").mockImplementation((...args) => {
    if (!args.some((arg) => arg instanceof RangeError)) original(...args);
  });
  onTestFinished(() => spy.mockRestore());
}
