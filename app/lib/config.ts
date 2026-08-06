const STORAGE_KEYS = {
  apiKey: "docuquery.apiKey",
  baseUrl: "docuquery.baseUrl",
  tenantId: "docuquery.tenantId",
};

const DEFAULT_TENANT_ID = "e350d178-b35e-4353-93f8-2a2d8b8353f3";

function fromEnv(key: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[key];
  return value?.trim() ?? "";
}

function fromStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export type ApiConfig = {
  baseUrl: string;
  apiKey: string;
  tenantId: string;
};

/**
 * Connection details are resolved under the hood so the UI never surfaces them.
 * Precedence: environment variables, then previously stored values, then defaults.
 */
export function getApiConfig(): ApiConfig {
  return {
    baseUrl: fromEnv("VITE_API_URL") || fromStorage(STORAGE_KEYS.baseUrl) || "http://localhost:8000",
    apiKey: fromEnv("VITE_API_KEY") || fromStorage(STORAGE_KEYS.apiKey),
    tenantId: fromEnv("VITE_TENANT_ID") || fromStorage(STORAGE_KEYS.tenantId) || DEFAULT_TENANT_ID,
  };
}

export function hasApiKey(): boolean {
  return Boolean(getApiConfig().apiKey);
}
