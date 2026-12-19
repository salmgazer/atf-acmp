"use client";

import { useParams } from "next/navigation";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ThreadDetail } from "@/components/forum";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";
import { MessageSquare } from "lucide-react";
import { ParticipantBackLink, ParticipantPageState } from "@/components/participants/participant-page";

function ThreadContent() {
  const params = useParams();
  const threadId = params.id as string;
  const { data: participant, isLoading, refetch } = useCurrentParticipant();

  if (isLoading) return <ParticipantPageState loading title="Loading discussion…" />;
  if (!participant || !threadId) return <div className="space-y-3">
    <ParticipantBackLink href="/participant/forum">Back to forum</ParticipantBackLink>
    <ParticipantPageState icon={MessageSquare} title="Could not open this discussion" retry={!participant ? () => void refetch() : undefined} />
  </div>;

  return (
    <ThreadDetail
      threadId={threadId}
      basePath="/participant/forum"
      currentUserId={participant.id}
      currentUserType="participant"
      isStaff={false}
    />
  );
}

export default function ParticipantForumThreadPage() {
  return (
    <ProtectedRoute portal="participant">
      <ParticipantLayout>
        <ThreadContent />
      </ParticipantLayout>
    </ProtectedRoute>
  );
}
