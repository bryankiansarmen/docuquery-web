import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../../app/root";

// Rendered without a router, so the way back can only be a link that loads the page anew.
function show(error: unknown) {
  return render(<ErrorBoundary {...({ error } as Parameters<typeof ErrorBoundary>[0])} />);
}

const routeError = (status: number) => ({ status, statusText: "upstream db-7 refused", internal: false, data: "trace" });
const heading = () => screen.getByRole("heading", { level: 1 });
const wayBack = () => screen.getByRole("link", { name: "Back to DocuQuery" });

describe("error page", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says that a page was not found", () => {
    show(routeError(404));

    expect(heading()).toHaveTextContent("Page not found");
    expect(wayBack()).toHaveAttribute("href", "/");
    expect(document.title).toBe("Page not found · DocuQuery");
  });

  it.each([
    ["a thrown error", new Error("secret at db-7")],
    ["another HTTP error", routeError(500)],
  ])("tells nothing internal about %s in production", (_name, error) => {
    vi.stubEnv("DEV", false);
    const { container } = show(error);

    expect(heading()).toHaveTextContent("Something went wrong");
    expect(container).not.toHaveTextContent(/secret|db-7|trace|Error:/);
    expect(wayBack()).toHaveAttribute("href", "/");
  });

  it("shows the error and its stack while developing", () => {
    const { container } = show(new Error("secret at db-7"));

    expect(screen.getByText("secret at db-7")).toBeInTheDocument();
    expect(container.querySelector("pre")).toHaveTextContent("Error: secret at db-7");
  });
});
