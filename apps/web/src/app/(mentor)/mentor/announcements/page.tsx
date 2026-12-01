"use client";
import { AnnouncementFeed } from "@/components/announcements/announcement-feed";
import { MentorLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
export default function MentorAnnouncementsPage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><AnnouncementFeed portal="mentor" /></MentorLayout></ProtectedRoute>;
}
