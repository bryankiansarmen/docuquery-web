import { useEffect, useRef, type ReactNode } from "react";
import { useIsDesktop } from "../hooks/useIsDesktop";
import { CloseIcon } from "./icons";

/** For the `aria-controls` of the button that opens the drawer, which gets the focus back. */
export const SIDEBAR_ID = "library-sidebar";

type SidebarProps = {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
};

/** A column beside the conversation, or below `md` a drawer. The page must make the rest inert while it is open. */
export function Sidebar({ open, onClose, children }: SidebarProps) {
  const isDesktop = useIsDesktop();
  const sidebarRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const isOpenDrawer = open && !isDesktop;

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpenDrawer;
    if (isOpenDrawer) {
      closeRef.current!.focus({ preventScroll: true });
    } else if (wasOpen && !isDesktop) {
      document.querySelector<HTMLElement>(`[aria-controls="${SIDEBAR_ID}"]`)?.focus();
    } else if (wasOpen) {
      // The window has grown, which hides Close and the toggle. The rest of the sidebar stays.
      const sidebar = sidebarRef.current!;
      const focused = document.activeElement;
      if (focused !== closeRef.current && sidebar.contains(focused)) return;
      sidebar.querySelectorAll("button")[1]?.focus(); // the one after Close
    }
  }, [isOpenDrawer, isDesktop]);

  useEffect(() => {
    if (!isOpenDrawer) return;
    // On the document, because a tap on plain text leaves the focus on no element.
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      // The rest of the page is inert, so Tab could only leave past either end.
      const buttons = sidebarRef.current!.querySelectorAll("button");
      const [first, last] = [buttons[0], buttons[buttons.length - 1]];
      if (document.activeElement !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpenDrawer, onClose]);

  // Otherwise the drawer would be open again once the window shrinks.
  useEffect(() => {
    if (open && isDesktop) onClose();
  }, [open, isDesktop, onClose]);

  return (
    <>
      {isOpenDrawer && (
        <div
          data-backdrop
          aria-hidden
          onClick={onClose}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm touch-none md:hidden"
        />
      )}
      <aside
        ref={sidebarRef}
        id={SIDEBAR_ID}
        role={isOpenDrawer ? "dialog" : undefined}
        aria-label="Documents and conversations"
        inert={!open && !isDesktop}
        className={`fixed inset-y-0 left-0 z-40 w-[300px] max-w-[85vw] flex flex-col border-r border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-xl md:shadow-none transition-transform duration-200 ease-out md:static md:shrink-0 md:translate-x-0 ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="md:hidden shrink-0 flex items-center justify-between px-4 h-14 border-b border-gray-200 dark:border-gray-800">
          <span className="text-sm font-medium text-gray-700 dark:text-gray-200">Documents &amp; conversations</span>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex size-10 items-center justify-center rounded-lg text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
          >
            <CloseIcon className="size-5" />
          </button>
        </div>
        {/* Each list may take what the other leaves, and they share the height when both are long. */}
        <div className="flex-1 min-h-0 grid grid-cols-1 grid-rows-[repeat(2,minmax(0,max-content))]">{children}</div>
      </aside>
    </>
  );
}
