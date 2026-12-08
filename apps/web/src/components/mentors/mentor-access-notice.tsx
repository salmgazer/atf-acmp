"use client";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";

export function MentorAccessNotice({ reason, error = false, retry }: { reason?: string; error?: boolean; retry?: () => unknown }) {
  return <section aria-label="Mentor access" className="rounded-xl border bg-muted/30 px-5 py-10 text-center">
    <Lock aria-hidden="true" className="mx-auto mb-4 h-9 w-9 text-muted-foreground" />
    <h1 className="text-xl font-semibold">{error ? "Could not verify mentor access" : "Mentors unlock after proposal approval"}</h1>
    <p className="mx-auto mt-3 max-w-xl text-sm text-muted-foreground">{error ? "Please retry. Mentor profiles and booking stay unavailable until your team’s access is verified." : reason || "Submit Stage 3, Submit a proposal, and wait for ATF to approve the proposal for your current brief before accessing mentors or booking sessions."}</p>
    <div className="mt-5 flex flex-wrap justify-center gap-3">{error && retry && <Button variant="outline" onClick={() => retry()}>Retry mentor access</Button>}<Button asChild variant="outline"><Link href="/participant/submissions">View proposal stage</Link></Button></div>
  </section>;
}
