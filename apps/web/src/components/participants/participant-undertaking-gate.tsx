"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PARTICIPANT_UNDERTAKING as terms, PARTICIPANT_UNDERTAKING_VERSION, PARTICIPANT_UNDERTAKING_SHA256, type ParticipantBriefUndertakingStatus } from "@acmp/shared";
import { useAuthStore } from "@/lib/stores/auth-store";
import { signOut } from "@/lib/auth";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { useAcceptBriefUndertaking } from "@/lib/api/hooks/use-brief-undertaking";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

export function ParticipantUndertakingGate({ children }: { children: ReactNode }) {
  const user = useAuthStore(state => state.user);
  const authenticated = useAuthStore(state => state.isAuthenticated);
  const pathname = usePathname();
  const enabled = authenticated && user?.role === "participant" && !user.impersonation && pathname.startsWith("/participant") && !/\/(login|forgot-password|reset-password)(\/|$)/.test(pathname);
  const participant = useCurrentParticipant({ enabled, refetchInterval: enabled ? 30000 : false });
  const refetch = participant.refetch;
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => { void refetch(); };
    window.addEventListener("brief-undertaking-required", refresh);
    return () => window.removeEventListener("brief-undertaking-required", refresh);
  }, [enabled, refetch]);
  const status = participant.data?.id === user?.id ? participant.data?.briefUndertaking : undefined;
  if (!enabled || !status?.required || !status.assignment) return children;
  return <UndertakingDialog key={`${status.assignment.id}:${status.documentVersion}`} status={status} />;
}

function UndertakingDialog({ status }: { status: ParticipantBriefUndertakingStatus }) {
  const [confirmed, setConfirmed] = useState([false, false, false]);
  const [leaving, setLeaving] = useState(false);
  const accept = useAcceptBriefUndertaking();
  const currentDocument = status.documentVersion === PARTICIPANT_UNDERTAKING_VERSION && status.documentSha256 === PARTICIPANT_UNDERTAKING_SHA256;
  const logout = async () => { setLeaving(true); await signOut(); window.location.replace("/participant/login"); };
  return <Dialog open>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-3xl flex-col gap-4 overflow-y-auto p-4 sm:p-6 [&>button:last-child]:hidden" onEscapeKeyDown={event => event.preventDefault()} onPointerDownOutside={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
      <div className="space-y-2">
        <DialogTitle>Data use and confidentiality undertaking</DialogTitle>
        <DialogDescription>Before continuing, personally review and accept this undertaking for the brief your team is working on. Your acceptance records your agreement to these terms.</DialogDescription>
        <p className="text-sm"><strong>{status.assignment!.teamName}</strong> · {status.assignment!.briefTitle}</p>
        <a href={status.pdfPath} target="_blank" rel="noopener noreferrer" className="text-sm text-primary underline">Open the original PDF</a>
      </div>
      {!currentDocument ? <div role="alert" className="space-y-3"><p>The undertaking has been updated. Reload to read the latest version before accepting.</p><Button onClick={() => window.location.reload()}>Reload</Button></div> : <>
        <div role="region" aria-label="Undertaking terms" tabIndex={0} className="min-h-32 space-y-4 rounded-lg border bg-muted/30 p-4 text-sm sm:max-h-[40dvh] sm:shrink-0 sm:overflow-y-auto">
          <h2 className="font-semibold">{terms.title}</h2><p>{terms.subtitle}</p>
          {terms.introduction.map(text => <p key={text}>{text}</p>)}
          <p className="font-semibold">{terms.notice}</p>
          {terms.sections.map(section => <section key={section.title}><h3 className="mb-1 font-semibold">{section.title}</h3><p>{section.text}</p></section>)}
          <p className="font-semibold">{terms.acceptance}</p><p>{terms.record}</p>
        </div>
        <div className="space-y-3 text-sm">
          {["I confirm that I am 18 years of age or older.", "I confirm that all information I have provided to ATF, including my date of birth, is true and accurate.", "I have fully read and agree to abide by all the terms of this undertaking."].map((text, index) => <label key={text} className="flex cursor-pointer items-start gap-3"><Checkbox className="mt-0.5 shrink-0" checked={confirmed[index]} disabled={accept.isPending} onCheckedChange={checked => setConfirmed(values => values.map((value, i) => i === index ? checked === true : value))} /><span>{text}</span></label>)}
          <p className="text-xs text-muted-foreground">Your name, acceptance time, document version and current brief will be recorded. Each teammate accepts individually.</p>
        </div>
        {accept.isError && <p role="alert" className="text-sm text-destructive">{accept.error.message || "Unable to record your acceptance. Please try again."}</p>}
        <Button disabled={!confirmed.every(Boolean) || accept.isPending || leaving} onClick={() => accept.mutate(status)}>{accept.isPending ? "Recording acceptance…" : "I Accept"}</Button>
      </>}
      <div className="space-y-2 border-t pt-3 text-xs text-muted-foreground"><p>If you cannot truthfully confirm these statements, contact <a className="underline" href="mailto:data@africantechnologyforum.org">data@africantechnologyforum.org</a>.</p><Button variant="ghost" size="sm" disabled={leaving || accept.isPending} onClick={logout}>{leaving ? "Signing out…" : "Sign out"}</Button></div>
    </DialogContent>
  </Dialog>;
}
