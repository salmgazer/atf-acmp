"use client";

import { MessageSquare } from "lucide-react";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { CategoryList } from "@/components/forum";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { useCurrentParticipant } from "@/lib/api/hooks/use-participants";

function ForumContent() {
  const { data: participant, isLoading, refetch } = useCurrentParticipant();

  return (
    <div className="space-y-5 pb-6">
      <ParticipantPageHeader title="Discussion Forum" description="Browse conversations and ask other participants for help." />
      {isLoading ? <ParticipantPageState loading title="Loading the forum…" />
        : !participant ? <ParticipantPageState icon={MessageSquare} title="Could not open the forum" retry={() => void refetch()} />
        : <CategoryList cohortId={participant.cohortId} basePath="/participant/forum" />}
    </div>
  );
}

export default function ParticipantForumPage() {
  return <ProtectedRoute portal="participant"><ParticipantLayout><ForumContent /></ParticipantLayout></ProtectedRoute>;
}
