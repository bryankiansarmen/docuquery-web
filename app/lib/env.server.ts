import fs from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Read a server-only environment variable.
 *
 * Production deployments set real process environment variables. Local
 * development can keep them in `.env`; this loads that file once without
 * adding a dependency, and never exposes the values to the browser bundle.
 */
export function serverEnv(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  if (loaded) return process.env[name];
  loaded = true;

  try {
    const contents = fs
      .readFileSync(path.join(process.cwd(), ".env"), "utf8")
      .replace(/^\uFEFF/, "");
    for (const line of contents.split(/\r?\n/)) {
      const match = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
      if (!match) continue;
      const [, key, raw = ""] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = raw.replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch {
    // No .env file (production images normally do not include one).
  }

  return process.env[name];
}
