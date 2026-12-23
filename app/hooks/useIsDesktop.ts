import { useSyncExternalStore } from "react";

const MD_QUERY = "(min-width: 48rem)"; // Tailwind's `md`

function subscribe(onChange: () => void) {
  const query = window.matchMedia(MD_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether the window is at least `md` wide. The server cannot know, so it and the first client render say yes. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(MD_QUERY).matches,
    () => true,
  );
}
