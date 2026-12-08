"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useAuthStore } from "@/lib/stores/auth-store";
import { participantViewActive, readParticipantView, endParticipantView } from "@/lib/stores/participant-view-storage";
import { Button } from "@/components/ui/button";

export function ParticipantViewBoundary({ children }: { children: ReactNode }) {
  const user = useAuthStore(state => state.user);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [now, setNow] = useState(0), [leaving, setLeaving] = useState(false);
  const active = mounted && (!!user?.impersonation || participantViewActive());
  const expiry = Date.parse(user?.impersonation?.expiresAt || readParticipantView()?.expiresAt || "");
  const [ended, setEnded] = useState(false);
  const expired = active && (ended || !user?.impersonation || !Number.isFinite(expiry) || (now > 0 && now >= expiry));
  useEffect(() => { const end = () => setEnded(true); window.addEventListener("participant-view-ended", end); return () => window.removeEventListener("participant-view-ended", end); }, []);
  useEffect(() => { if (!active) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [active]);
  const exit = () => { setLeaving(true); void endParticipantView(); };
  if (!active) return children;
  return <div className="flex h-dvh flex-col"><div role="region" aria-label="Read-only participant view" className="relative z-[100] flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-amber-500/40 bg-amber-100 px-4 py-3 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
    <div><p className="text-sm font-semibold">Read-only participant view{user ? ` · ${user.firstName || ""} ${user.lastName || ""}`.trimEnd() : ""}</p><p className="text-xs">{expired ? "This view has expired. Return to staff to start another view." : "Changes, messages and read receipts are disabled."}{!expired && now > 0 && ` Ends in ${Math.max(0, Math.ceil((expiry - now) / 60000))} min.`}</p></div>
    <Button variant="outline" size="sm" disabled={leaving} onClick={exit}>{leaving ? "Returning…" : "Return to staff"}</Button>
  </div><div className="min-h-0 flex-1 overflow-auto" onSubmitCapture={event => { event.preventDefault(); event.stopPropagation(); }}>{expired ? <div role="alert" className="p-8">Your participant view has ended. Use Return to staff to continue.</div> : children}</div></div>;
}
