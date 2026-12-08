import type { StateStorage } from "zustand/middleware";
import { participantViewActive, readViewAuth, writeViewAuth, removeViewAuth } from "./participant-view-storage";

export const AUTH_STORAGE_KEY = "acmp-auth-store";
export const AUTH_STORAGE_VERSION = 0;
const portals = ["staff", "participant", "partner", "mentor"];
const roles = ["super_admin", "program_manager", "evaluator", "viewer", "participant", "organization", "mentor"];

export function readAuthItem(key: string): string | null {
  if (participantViewActive()) return readViewAuth(key);
  try { return typeof window === "undefined" ? null : window.localStorage.getItem(key); }
  catch { return null; }
}

export function writeAuthItem(key: string, value: string): boolean {
  if (participantViewActive()) return writeViewAuth(key, value);
  try { window.localStorage.setItem(key, value); return true; }
  catch { return false; }
}

export function removeAuthItem(key: string): void {
  if (participantViewActive()) { removeViewAuth(key); return; }
  try { window.localStorage.removeItem(key); } catch { /* Storage can be blocked by browser settings. */ }
}

export function writeAuthCookie(value: string): void {
  if (participantViewActive()) return;
  try { document.cookie = value; } catch { /* A blocked cookie must not prevent local recovery. */ }
}

function restoreAuthCookies(portal: string): boolean {
  writeAuthCookie("auth_token=present; path=/; max-age=604800; samesite=lax");
  writeAuthCookie(`auth_portal=${portal}; path=/; max-age=604800; samesite=lax`);
  try {
    const cookies = document.cookie.split(";").map(value => value.trim());
    return cookies.includes("auth_token=present") && cookies.includes(`auth_portal=${portal}`);
  } catch { return false; }
}

export function clearBrowserAuth(): void {
  if (participantViewActive()) return;
  for (const key of [AUTH_STORAGE_KEY, "auth_token", "refresh_token"]) removeAuthItem(key);
  writeAuthCookie("auth_token=; path=/; max-age=0");
  writeAuthCookie("auth_portal=; path=/; max-age=0");
}

/** Invalid browser data is discarded; it never grants access or holds hydration open. */
export const authSessionStorage: StateStorage = {
  getItem(key) {
    if (typeof window === "undefined") return null;
    const raw = readAuthItem(key);
    try {
      const saved = raw ? JSON.parse(raw) : null;
      const state = saved?.state;
      if (!state || state.isAuthenticated !== true || typeof state.token !== "string" || !state.token ||
        typeof state.user?.id !== "string" || !state.user.id || typeof state.user?.email !== "string" ||
        !roles.includes(state.user.role) || !portals.includes(state.portal)) {
        clearBrowserAuth();
        return null;
      }
      // Older sessions can lack the separate request-header token. Restore it from
      // the saved session; the API still verifies it before protected content renders.
      if (!readAuthItem("auth_token") && !writeAuthItem("auth_token", state.token)) {
        clearBrowserAuth(); return null;
      }
      // Saved storage can outlive the middleware marker cookie. Restore the
      // marker so the API can validate/renew the session instead of bouncing
      // between the login page and dashboard. Blocked cookies require sign-in.
      if (!participantViewActive() && !restoreAuthCookies(state.portal)) {
        clearBrowserAuth(); return null;
      }
      return raw;
    } catch {
      clearBrowserAuth(); return null;
    }
  },
  setItem(key, value) { writeAuthItem(key, value); },
  removeItem(key) { removeAuthItem(key); },
};

/** Check browser persistence before marking a new login authenticated. */
export function saveBrowserLogin(state: { user: unknown; token: string; portal: string; isAuthenticated: boolean }): void {
  if (typeof window === "undefined") return;
  const failure = "Your browser could not save your session. Allow cookies and site storage, then try again.";
  if (!writeAuthItem("auth_token", state.token) ||
    !writeAuthItem(AUTH_STORAGE_KEY, JSON.stringify({ state, version: AUTH_STORAGE_VERSION }))) {
    clearBrowserAuth(); throw new Error(failure);
  }
  if (!restoreAuthCookies(state.portal)) {
    clearBrowserAuth(); throw new Error(failure);
  }
  removeAuthItem("refresh_token");
}
