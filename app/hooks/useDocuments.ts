import { useCallback, useEffect, useRef, useState } from "react";
import { listDocuments, type DocumentMeta } from "../lib/api";

export type LibraryStatus = "loading" | "ready" | "error";

/** `first` followed by the documents of `rest` that it does not already hold. */
function merge(first: DocumentMeta[], rest: DocumentMeta[]): DocumentMeta[] {
  const seen = new Set(first.map((d) => d.document_id));
  return [...first, ...rest.filter((d) => !seen.has(d.document_id))];
}

/** The document library: loaded on mount, newest first, one page at a time. */
export function useDocuments() {
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<LibraryStatus>("loading");

  // Refs hold what async callbacks must read after other requests have finished.
  const documentsRef = useRef<DocumentMeta[]>([]);
  const totalRef = useRef(0);
  const startedRef = useRef(0);
  const appliedRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const show = useCallback((docs: DocumentMeta[], count: number) => {
    documentsRef.current = docs;
    totalRef.current = count;
    setDocuments(docs);
    setTotal(count);
  }, []);

  /** Reload the first page. Never rejects: resolves with the documents shown. */
  const refresh = useCallback(async (): Promise<DocumentMeta[]> => {
    const request = ++startedRef.current;
    try {
      const page = await listDocuments();
      if (request > appliedRef.current) {
        appliedRef.current = request;
        show(merge(page.documents, documentsRef.current), page.total);
        setStatus("ready");
      }
    } catch {
      if (request > appliedRef.current) {
        appliedRef.current = request;
        setStatus("error");
      }
    }
    return documentsRef.current;
  }, [show]);

  /** Append the next page. Rejects on failure, leaving the list as it is. */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || documentsRef.current.length >= totalRef.current) return;
    loadingMoreRef.current = true;
    try {
      const page = await listDocuments(documentsRef.current.length);
      show(merge(documentsRef.current, page.documents), page.total);
    } finally {
      loadingMoreRef.current = false;
    }
  }, [show]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { documents, total, status, refresh, loadMore };
}
