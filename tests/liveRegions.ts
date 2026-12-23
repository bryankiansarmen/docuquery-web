const LIVE = "[role=alert], [role=status], [role=log], [aria-live]";

/** Record what screen readers are given to read. The returned function empties the record. */
export function recordAnnouncements(): () => string[] {
  const observer = new MutationObserver((records) => pending.push(...records));
  const pending: MutationRecord[] = [];
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });

  return () => {
    const records = [...pending.splice(0), ...observer.takeRecords()];
    const changed = records.flatMap((r) => (r.type === "characterData" ? [r.target] : [...r.addedNodes]));
    return changed
      .filter((node) => (node instanceof Element ? node : node.parentElement)?.closest(LIVE))
      .map((node) => node.textContent ?? "")
      .filter((text) => text !== "");
  };
}
