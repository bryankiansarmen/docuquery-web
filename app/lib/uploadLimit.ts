// Vercel refuses requests over 4.5 MB, and the form around the file takes some of that.
export const MAX_FILE_MB = 4;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
export const FILE_TOO_LARGE = `File too large. Maximum size is ${MAX_FILE_MB} MB`;
