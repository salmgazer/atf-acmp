"use client";

import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantPageHeader } from "@/components/participants/participant-page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClipboardList, MessageSquare } from "lucide-react";
import { MyReviewsList, ReceivedReviewsList } from "@/components/peer-reviews";

export default function PeerReviewsPage() {
  return (
    <ProtectedRoute portal="participant">
      <ParticipantLayout>
        <div className="space-y-5 pb-6">
          <ParticipantPageHeader title="Peer Reviews" description="Review assigned teams and read feedback from your peers." />
      <Tabs defaultValue="assigned" className="space-y-6">
        <TabsList className="h-auto max-w-full flex-wrap">
          <TabsTrigger value="assigned">
            <ClipboardList className="mr-2 h-4 w-4" />
            My Assignments
          </TabsTrigger>
          <TabsTrigger value="received">
            <MessageSquare className="mr-2 h-4 w-4" />
            Received Reviews
          </TabsTrigger>
        </TabsList>

        <TabsContent value="assigned">
          <MyReviewsList />
        </TabsContent>

        <TabsContent value="received">
          <ReceivedReviewsList />
        </TabsContent>
      </Tabs>
        </div>
      </ParticipantLayout>
    </ProtectedRoute>
  );
}
