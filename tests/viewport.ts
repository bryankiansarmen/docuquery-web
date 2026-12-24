import { act } from "@testing-library/react";
import { vi } from "vitest";

/** jsdom has no matchMedia. Stub it, and return a way to cross the `md` breakpoint. */
export function stubViewport(size: "mobile" | "desktop") {
  const listeners = new Set<() => void>();
  const query = {
    matches: size === "desktop",
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("matchMedia", () => query);

  return (next: "mobile" | "desktop") =>
    act(() => {
      query.matches = next === "desktop";
      listeners.forEach((listener) => listener());
    });
}
