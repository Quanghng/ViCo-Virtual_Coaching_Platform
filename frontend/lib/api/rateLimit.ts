import { isAxiosError } from "axios";

/** Message for a 429 from a rate-limited endpoint, or null for any other error. */
export function rateLimitMessage(error: unknown): string | null {
  if (!isAxiosError(error) || error.response?.status !== 429) return null;
  const minutes = Math.ceil(Number(error.response.headers?.["retry-after"]) / 60);
  if (!(minutes > 0)) return "Too many attempts. Please try again later.";
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}
