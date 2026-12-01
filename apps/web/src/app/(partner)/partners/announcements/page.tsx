"use client";
import { AnnouncementFeed } from "@/components/announcements/announcement-feed";
import { PartnerLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
export default function PartnerAnnouncementsPage() {
  return <ProtectedRoute portal="partner"><PartnerLayout><AnnouncementFeed portal="organization" /></PartnerLayout></ProtectedRoute>;
}
