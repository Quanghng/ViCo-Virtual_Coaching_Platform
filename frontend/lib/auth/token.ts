const TOKEN_KEY = "access_token";

/** Read the JWT from localStorage, falling back to a non-HttpOnly cookie. */
export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;

  const fromStorage = window.localStorage.getItem(TOKEN_KEY);
  if (fromStorage) return fromStorage;

  const match = document.cookie.match(
    new RegExp(`(?:^|; )${TOKEN_KEY}=([^;]*)`),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

export function setAccessToken(token: string): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearAccessToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  document.cookie = `${TOKEN_KEY}=; Max-Age=0; path=/`;
}
