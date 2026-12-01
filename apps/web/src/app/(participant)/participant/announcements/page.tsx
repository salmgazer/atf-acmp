"use client";
import { AnnouncementFeed } from "@/components/announcements/announcement-feed";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
export default function ParticipantAnnouncementsPage() {
  return <ProtectedRoute portal="participant"><ParticipantLayout><AnnouncementFeed portal="participant" /></ParticipantLayout></ProtectedRoute>;
}
