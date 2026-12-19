"use client";

import { use } from "react";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { JournalForm } from "@/components/journals";
import { useJournal } from "@/lib/api/hooks/use-journals";
import { BookOpen } from "lucide-react";
import { ParticipantBackLink, ParticipantPageState } from "@/components/participants/participant-page";

interface PageProps {
  params: Promise<{ id: string }>;
}

function EditJournalContent({ id }: { id: string }) {
  const { data: entry, isLoading, isError, refetch } = useJournal(id);

  return (
    <ParticipantLayout>
      {isLoading ? <ParticipantPageState loading title="Loading journal entry…" />
        : isError || !entry ? <div className="space-y-3">
          <ParticipantBackLink href="/participant/journals">Back to journals</ParticipantBackLink>
          <ParticipantPageState icon={BookOpen} title="Could not open this entry" retry={() => void refetch()} />
        </div>
        : <JournalForm existingEntry={entry} />}
    </ParticipantLayout>
  );
}

export default function EditJournalPage({ params }: PageProps) {
  const { id } = use(params);

  return (
    <ProtectedRoute portal="participant">
      <EditJournalContent id={id} />
    </ProtectedRoute>
  );
}
