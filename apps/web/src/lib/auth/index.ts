import { apiClient, withSessionRenewal } from "@/lib/api/client";
import { useAuthStore, type AuthUser, type Portal } from "@/lib/stores/auth-store";
import { rateLimitError } from "@/lib/api/rate-limit";
import { participantViewActive, endParticipantView } from "@/lib/stores/participant-view-storage";

interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
}

/**
 * Sign in with email and password
 */
export async function signInWithEmail(
  email: string,
  password: string,
  portal: Portal
): Promise<{ user: AuthUser; token: string }> {
  const response = await apiClient.post<LoginResponse>("/auth/login", {
    email,
    password,
    portal: portal === "partner" ? "organization" : portal,
  });

  const { accessToken, user } = response.data;

  return { user, token: accessToken };
}

/**
 * Sign out and clear local state
 */
export async function signOut(): Promise<void> {
  if (participantViewActive()) { await endParticipantView(); return; }
  try {
await apiClient.post("/auth/logout", {});
  } catch (error) {
    console.error("Logout error:", error);
  } finally {
    if (typeof window !== "undefined") {
      localStorage.removeItem("refresh_token");
    }
    useAuthStore.getState().logout();
  }
}

/**
 * Refresh access token using refresh token
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (participantViewActive()) return null;
try {
    const response = await apiClient.post<LoginResponse>("/auth/refresh", {});

    const { accessToken, user } = response.data;

    // Update store with new token and user
    useAuthStore.getState().setToken(accessToken);
    useAuthStore.getState().setUser(user);

    return accessToken;
  } catch (error) {
    // Refresh failed, logout
    const limited = rateLimitError(error);
    if (limited) throw limited;
    signOut();
    return null;
  }
}

/**
 * Change password for current user
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<LoginResponse & { message: string }> {
  return withSessionRenewal(async () => {
    const response = await apiClient.post<LoginResponse & { message: string }>("/auth/change-password", {
      currentPassword,
      newPassword,
    });
    const store = useAuthStore.getState();
    store.setToken(response.data.accessToken);
    store.setUser({ ...store.user, ...response.data.user, mustChangePassword: false });
    return response.data;
  });
}

/**
 * Request magic link code (for organizations/mentors)
 */
export async function requestMagicLink(email: string, portal: Portal): Promise<void> {
  await apiClient.post("/auth/magic-link", { email, portal: portal === "partner" ? "organization" : portal });
}

/**
 * Verify magic link code
 */
export async function verifyMagicCode(
  email: string,
  code: string
): Promise<{ user: AuthUser; token: string }> {
  const response = await apiClient.post<LoginResponse>("/auth/verify-code", {
    email,
    code,
  });

  const { accessToken, refreshToken, user } = response.data;

  // Store refresh token
  if (typeof window !== "undefined") {
    localStorage.setItem("refresh_token", refreshToken);
  }

  return { user, token: accessToken };
}
