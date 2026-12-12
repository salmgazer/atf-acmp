"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { MentorLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ChatView } from "@/components/chat";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/lib/stores/auth-store";
import { useCurrentMentor } from "@/lib/api/hooks/use-mentors";

function ChatLoading() {
  return (
    <div role="status" className="flex h-full items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
      <Loader2 aria-hidden className="size-5 motion-safe:animate-spin" /> Loading chat…
    </div>
  );
}

function ChatContent() {
  const token = useAuthStore((state) => state.token);
  const profile = useCurrentMentor();
  const searchParams = useSearchParams();
  const requestedChannelId = searchParams.get("channelId") ?? searchParams.get("channel");
  const requestedTeamId = searchParams.get("team");

  if (profile.isPending) return <ChatLoading />;
  if (profile.isError || !profile.data || !token) {
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
        <p>Couldn’t load your mentor chat.</p>
        <Button variant="outline" size="sm" onClick={() => void profile.refetch()}>Try again</Button>
      </div>
    );
  }

  return <ChatView
    key={`${requestedChannelId ?? ""}:${requestedTeamId ?? ""}`}
    token={token}
    currentUserId={profile.data.id}
    currentUserType="mentor"
    requestedChannelId={requestedChannelId}
    requestedTeamId={requestedTeamId}
  />;
}

export default function MentorChatPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout noPadding>
    <Suspense fallback={<ChatLoading />}><ChatContent /></Suspense>
  </MentorLayout></ProtectedRoute>;
}
