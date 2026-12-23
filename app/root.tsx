import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import "./app.css";

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

/** Replaces the page when it cannot be shown. Internal details are for development only. */
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const isNotFound = isRouteErrorResponse(error) && error.status === 404;
  const title = isNotFound ? "Page not found" : "Something went wrong";
  const bug = import.meta.env.DEV && error instanceof Error ? error : undefined;

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center gap-3 p-6 text-center text-gray-900 dark:text-gray-100">
      <title>{`${title} · DocuQuery`}</title>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-sm text-gray-600 dark:text-gray-300 wrap-anywhere">
        {bug?.message ?? (isNotFound ? "There is nothing at this address." : "Please try again.")}
      </p>
      {/* Not a router link: loading the page anew also recovers from one that crashed. */}
      <a
        href="/"
        className="mt-2 inline-flex min-h-10 items-center rounded-xl bg-blue-600 hover:bg-blue-700 px-4 text-sm font-medium text-white transition-colors"
      >
        Back to DocuQuery
      </a>
      {bug?.stack && (
        <pre className="mt-4 w-full max-w-3xl overflow-x-auto text-left text-xs">
          <code>{bug.stack}</code>
        </pre>
      )}
    </main>
  );
}
