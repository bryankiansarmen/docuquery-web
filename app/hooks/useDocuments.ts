import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, listDocuments, type DocumentMeta } from "../lib/api";

/** An API that is awake answers sooner than this. */
const SLOW_MS = 3000;

export type LibraryStatus = "loading" | "ready" | "error";

/** `first` followed by the documents of `rest` that it does not already hold. */
function merge(first: DocumentMeta[], rest: DocumentMeta[]): DocumentMeta[] {
  const seen = new Set(first.map((d) => d.document_id));
  return [...first, ...rest.filter((d) => !seen.has(d.document_id))];
}

/** Whether the server could not be reached or is failing, and not just busy or refusing. */
const isOutage = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

/**
 * The document library: loaded on mount, newest first, one page at a time.
 * `onError` is called for each load that fails, except those of `loadMore`'s next page.
 */
export function useDocuments({ onError }: { onError?: (background: boolean) => void } = {}) {
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<LibraryStatus>("loading");
  const [offline, setOffline] = useState(false);
  const [waking, setWaking] = useState(false); // a load takes so long that the server must be starting

  // Refs hold what async callbacks must read after other requests have finished.
  const onErrorRef = useRef(onError);
  const documentsRef = useRef<DocumentMeta[]>([]);
  const totalRef = useRef(0);
  const startedRef = useRef(0);
  const appliedRef = useRef(0); // the newest refresh that succeeded
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    onErrorRef.current = onError;
  });

  const show = useCallback((docs: DocumentMeta[], count: number) => {
    documentsRef.current = docs;
    totalRef.current = count;
    setDocuments(docs);
    setTotal(count);
  }, []);

  /**
   * Reload the first page. Never rejects: resolves with the documents shown.
   * `background` marks a reload that the user did not ask for.
   */
  const refresh = useCallback(async ({ background = false } = {}): Promise<DocumentMeta[]> => {
    const request = ++startedRef.current;
    const slow = setTimeout(() => setWaking(true), SLOW_MS);
    try {
      const page = await listDocuments();
      setOffline(false);
      if (request > appliedRef.current) {
        appliedRef.current = request;
        show(merge(page.documents, documentsRef.current), page.total);
        setStatus("ready");
      }
    } catch (error) {
      // A failure changes no documents, so an older refresh may still apply.
      if (request > appliedRef.current) {
        setStatus("error");
        setOffline(isOutage(error));
        onErrorRef.current?.(background);
      }
    } finally {
      clearTimeout(slow);
      setWaking(false);
    }
    return documentsRef.current;
  }, [show]);

  /** Append the next page. Rejects on failure, leaving the list as it is. */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || documentsRef.current.length >= totalRef.current) return;
    loadingMoreRef.current = true;
    try {
      const applied = appliedRef.current;
      const page = await listDocuments(documentsRef.current.length);
      setOffline(false);
      const shown = documentsRef.current;
      const docs = merge(shown, page.documents);
      // A refresh applied meanwhile knows the total better than this page.
      const count = appliedRef.current === applied ? page.total : totalRef.current;
      show(docs, count);
      // Uploads made since page one shift the offsets, hiding the new documents at the top.
      if (docs.length === shown.length && docs.length < count) await refresh();
    } finally {
      loadingMoreRef.current = false;
    }
  }, [show, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { documents, total, status, offline, waking, refresh, loadMore };
}
