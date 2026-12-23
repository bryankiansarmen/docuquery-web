import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom does not implement scrollIntoView. Server tests run in Node, without a DOM.
const hasDom = typeof window !== "undefined";
if (hasDom) Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  if (hasDom) localStorage.clear();
});
