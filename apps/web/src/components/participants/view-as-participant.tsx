"use client";
import { useState } from "react";
import { Eye, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api/client";
import { beginParticipantView, type ParticipantViewLogin } from "@/lib/stores/participant-view-storage";
import { useAuthStore } from "@/lib/stores/auth-store";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

export function ViewAsParticipant({
  participantId,
  name,
  menu = false,
  teamLead = false,
}: {
  participantId: string;
  name: string;
  menu?: boolean;
  teamLead?: boolean;
}) {
  const role = useAuthStore(state => state.user?.role);
  const [busy, setBusy] = useState(false);
  if (!role || !["super_admin", "program_manager"].includes(role)) return null;
  const start = async () => {
    setBusy(true);
    try {
      const login = await api.post<ParticipantViewLogin>("/admin/participant-views", { participantId });
      beginParticipantView(login, window.location.pathname + window.location.search, teamLead ? "/participant/team" : undefined);
    } catch (error) {
      setBusy(false);
      toast.error(error instanceof Error ? error.message : "Could not open participant view");
    }
  };
  const icon = busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Eye className="mr-2 h-4 w-4" />;
  const label = teamLead ? "View as team lead" : "View as participant";
  return menu ? <DropdownMenuItem disabled={busy} onSelect={event => { event.preventDefault(); void start(); }}>{icon}{label}</DropdownMenuItem>
    : <Button variant="outline" size="sm" disabled={busy} onClick={() => void start()} aria-label={teamLead ? undefined : `View as ${name}`} title={teamLead ? `View as ${name}` : undefined}>{icon}{label}</Button>;
}
