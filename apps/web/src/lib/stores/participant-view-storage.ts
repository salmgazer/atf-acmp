import type { AuthUser } from "./auth-store";

const KEY = "acmp-participant-view";
const PREFIX = KEY + ":";
// Keep a suspended/back-cached preview document isolated even after another
// navigation clears its tab storage. Only a new document can resume staff auth.
let participantViewDocument = false;
export interface ParticipantViewLogin { accessToken: string; user: AuthUser }
export function participantViewActive(): boolean {
  if (typeof window === "undefined") return false;
  try { participantViewDocument ||= window.sessionStorage.getItem(KEY) !== null; } catch { /* Retain the fail-closed document state. */ }
  return participantViewDocument;
}
export function readParticipantView(): { returnTo: string; expiresAt: string } | null {
  try { return JSON.parse(window.sessionStorage.getItem(KEY) || "null"); } catch { return null; }
}
export function readViewAuth(key: string): string | null {
  try { return window.sessionStorage.getItem(PREFIX + key); } catch { return null; }
}
export function writeViewAuth(key: string, value: string): boolean {
  try { window.sessionStorage.setItem(PREFIX + key, value); return true; } catch { return false; }
}
export function removeViewAuth(key: string): void { try { window.sessionStorage.removeItem(PREFIX + key); } catch { /* Fail closed if storage is unavailable. */ } }
export function beginParticipantView(
  login: ParticipantViewLogin,
  returnTo: string,
  destination: "/participant/dashboard" | "/participant/team" = "/participant/dashboard",
) {
  if (!login.user?.impersonation || typeof login.accessToken !== "string" || !login.accessToken.trim() ||
    !Number.isFinite(Date.parse(login.user.impersonation.expiresAt)) || Date.parse(login.user.impersonation.expiresAt) <= Date.now()) {
    throw new Error("The server did not provide a valid read-only participant view. Please try again.");
  }
  if (!/^\/staff\/(participants|teams)(?:[/?]|$)/.test(returnTo)) returnTo = "/staff/participants";
  // Separate tab-local storage: other staff tabs and the staff refresh cookie stay intact.
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ returnTo, expiresAt: login.user.impersonation.expiresAt }));
    if (!writeViewAuth("auth_token", login.accessToken) || !writeViewAuth("acmp-auth-store", JSON.stringify({ state: { user: login.user, token: login.accessToken, portal: "participant", isAuthenticated: true }, version: 0 }))) throw new Error("Could not save participant view");
  } catch {
    sessionStorage.removeItem(KEY); removeViewAuth("auth_token"); removeViewAuth("acmp-auth-store");
    throw new Error("Your browser could not open the participant view. Allow site storage and retry.");
  }
  window.location.assign(login.user.mustChangePassword || login.user.onboardingComplete === false ? "/participant/onboarding" : destination);
}
export async function endParticipantView() {
  const view = readParticipantView();
  try {
    const token = readViewAuth("auth_token");
    if (token) await fetch(`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api"}/auth/participant-view/end`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, credentials: "omit", signal: AbortSignal.timeout(5000) });
  } catch { /* Expiration or parent-session revocation must never trap staff in this view. */ }
  finally {
    sessionStorage.removeItem(KEY); removeViewAuth("auth_token"); removeViewAuth("acmp-auth-store");
    const path = view?.returnTo;
    window.location.replace(path && /^\/staff\/(participants|teams)(?:[/?]|$)/.test(path) ? path : "/staff/participants");
  }
}
