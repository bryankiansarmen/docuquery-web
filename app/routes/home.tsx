import { useCallback, useEffect, useRef, useState } from "react";
import type { Route } from "./+types/home";
import { ChatThread } from "../components/ChatThread";
import { Composer } from "../components/Composer";
import { DocumentHeading } from "../components/DocumentHeading";
import { DocumentList } from "../components/DocumentList";
import { DropZone } from "../components/DropZone";
import { Header } from "../components/Header";
import { SessionList } from "../components/SessionList";
import { Sidebar } from "../components/Sidebar";
import { Banner, Toast } from "../components/Toast";
import { UploadNews } from "../components/Uploads";
import { useChat } from "../hooks/useChat";
import { useDocuments } from "../hooks/useDocuments";
import { useIsDesktop } from "../hooks/useIsDesktop";
import { useToast } from "../hooks/useToast";
import { useUploads } from "../hooks/useUploads";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "DocuQuery Chat" },
    { name: "description", content: "Chat with your documents" },
  ];
}

export default function Home() {
  const { toasts, showToast, showMinorError } = useToast();
  const { documents, total, status: libraryStatus, offline, waking, refresh, loadMore } = useDocuments({
    onError: (background) => (background ? showMinorError : showToast)("Couldn't load your documents"),
  });
  const { uploads, uploadFiles, dismiss } = useUploads({ onReady: (id, name) => void handleReady(id, name) });
  const { documentId, sessionId, sessions, messages, status, selectDocument, openSession, newChat, send, stop, retry } =
    useChat({ onError: showToast });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [finishedUploads, setFinishedUploads] = useState<{ id: string; fileName: string }[]>([]);
  const restoredRef = useRef(false);
  const isDesktop = useIsDesktop();
  const isDrawerModal = drawerOpen && !isDesktop;
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const findDocument = (id: string) => documents.find((d) => d.document_id === id);
  // With more pages to load, an unlisted document may be on one of them.
  const isGone = (id: string) => !findDocument(id) && total <= documents.length;
  const selectedDoc = findDocument(documentId);
  // The row of a restored document may not be loaded.
  const documentName = selectedDoc?.file_name ?? (documentId ? "this document" : undefined);

  // Once the library has first loaded, check the saved document against it.
  useEffect(() => {
    if (libraryStatus !== "ready" || restoredRef.current) return;
    restoredRef.current = true;
    if (documentId && isGone(documentId)) selectDocument("");
  }, [libraryStatus, documents]);

  // Select a finished upload only if the user has nothing open to be taken from.
  useEffect(() => {
    if (finishedUploads.length === 0) return;
    // Keep any that were added since this render.
    setFinishedUploads((prev) => prev.filter((upload) => !finishedUploads.includes(upload)));
    let openId = documentId;
    for (const { id, fileName } of finishedUploads) {
      // Without its row the page cannot name the document, so only announce it.
      if (findDocument(id) && (!openId || isGone(openId))) {
        selectDocument(id);
        openId = id;
      } else {
        showToast(`${fileName} is ready`, "success");
      }
    }
  }, [finishedUploads]);

  async function handleReady(id: string, fileName: string) {
    await refresh({ background: true });
    // Handled in an effect, which sees the refreshed library.
    setFinishedUploads((prev) => [...prev, { id, fileName }]);
  }

  /** For the actions that show another conversation, which the drawer would cover. */
  function closingDrawer<Args extends unknown[]>(action: (...args: Args) => void) {
    return (...args: Args) => {
      action(...args);
      closeDrawer();
    };
  }

  return (
    <main className="h-dvh flex flex-col bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      <Header
        libraryStatus={libraryStatus}
        offline={offline}
        waking={waking}
        drawerOpen={drawerOpen}
        failedUploads={uploads.filter((task) => task.status === "failed").length}
        inert={isDrawerModal}
        onOpenDrawer={() => setDrawerOpen(true)}
        onNewChat={newChat}
      />
      {/* Below the header, where the open drawer's title and buttons are: then at the bottom instead. */}
      <div className={isDrawerModal ? "fixed inset-x-0 bottom-0 z-50 shadow-lg" : "relative z-50"}>
        <div role="status">
          {waking && (
            <Banner type="info">Waking up the server… It sleeps when nobody uses it, and can take a few minutes to start.</Banner>
          )}
        </div>
        <Toast toasts={toasts} />
        <UploadNews uploads={uploads} />
      </div>

      <div className="flex flex-1 min-h-0">
        <Sidebar open={drawerOpen} onClose={closeDrawer}>
          <DocumentList
            documents={documents}
            total={total}
            status={libraryStatus}
            uploads={uploads}
            activeId={documentId}
            onSelect={closingDrawer(selectDocument)}
            onFiles={uploadFiles}
            onLoadMore={() => loadMore().catch(() => showToast("Couldn't load more documents"))}
            onRetry={refresh}
            onDismissUpload={dismiss}
          />
          <SessionList
            sessions={sessions}
            activeId={sessionId}
            hasDocument={documentId !== ""}
            onOpen={closingDrawer(openSession)}
          />
        </Sidebar>

        <section inert={isDrawerModal} className="flex-1 flex flex-col min-w-0 min-h-0">
          <DocumentHeading doc={selectedDoc} isOpen={documentId !== ""} />
          <ChatThread messages={messages} status={status} documentName={documentName} onRetry={retry} />

          <footer className="px-4 py-3 border-t border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shrink-0 sm:px-6 sm:py-4">
            {/* A draft belongs to its document. */}
            <Composer
              key={documentId}
              disabled={!documentId || status === "loading"}
              busy={status === "waiting" || status === "streaming"}
              documentName={documentName}
              onSend={send}
              onStop={stop}
            />
          </footer>
        </section>
      </div>
      <DropZone onFiles={uploadFiles} />
    </main>
  );
}
