"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Camera, ExternalLink, Mail, Pencil, Plus, User, X } from "lucide-react";
import { toast } from "sonner";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { MentorLayout } from "@/components/layouts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PortalPageHeader, PortalPageState } from "@/components/ui/portal-page";
import { Textarea } from "@/components/ui/textarea";
import { useMyMentorProfile, useUpdateMyMentorProfile, useUploadMyMentorProfilePicture, type UpdateMentorDto } from "@/lib/api/hooks/use-mentors";

type ProfileDraft = Pick<UpdateMentorDto, "phone" | "bio" | "expertise" | "linkedinUrl">;

function ProfileContent() {
  const result = useMyMentorProfile();
  const profile = result.data;
  const update = useUpdateMyMentorProfile();
  const upload = useUploadMyMentorProfilePicture();
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [skill, setSkill] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = update.isPending || upload.isPending;

  if (result.isPending) return <PortalPageState loading title="Loading your profile…" />;
  if (result.isError || !profile) {
    return <PortalPageState icon={User} title="Couldn’t load your profile" retry={() => void result.refetch()} />;
  }

  const job = [profile.title, profile.company].filter(Boolean).join(" at ");
  const expertise = draft?.expertise ?? profile.expertise ?? [];

  function cancelEdit() {
    setDraft(null);
    setSkill("");
  }

  function addExpertise() {
    if (!draft || !skill.trim()) return;
    if (!expertise.includes(skill.trim())) setDraft({ ...draft, expertise: [...expertise, skill.trim()] });
    setSkill("");
  }

  async function save() {
    if (!draft) return;
    try {
      await update.mutateAsync({
        ...draft,
        expertise: Array.from(new Set([...expertise, skill.trim()].filter(Boolean))),
      });
      toast.success("Profile updated successfully");
      cancelEdit();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t save your profile.");
    }
  }

  async function uploadPicture(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error("Please select an image file");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Image must be less than 10 MB");
      return;
    }
    try {
      await upload.mutateAsync(file);
      toast.success("Profile picture updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn’t upload your profile picture.");
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <PortalPageHeader title="Your Profile" description="Manage the information teams see when they book time with you." action={!draft && (
        <Button variant="outline" disabled={busy} onClick={() => setDraft({ phone: profile.phone, bio: profile.bio, expertise: profile.expertise ?? [], linkedinUrl: profile.linkedinUrl })}>
          <Pencil aria-hidden className="size-4" /> Edit profile
        </Button>
      )} />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)]">
        <div className="min-w-0 space-y-4">
          <section aria-label="Mentor account" className="space-y-4 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-primary/10 text-lg font-bold text-primary">
                {profile.profileImageUrl ? <Image src={profile.profileImageUrl} alt="" fill unoptimized sizes="64px" className="object-cover" /> :
                  <span aria-hidden>{profile.firstName?.[0]}{profile.lastName?.[0]}</span>}
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="break-words font-bold tracking-tight">{profile.firstName} {profile.lastName}</h2>
                {job && <p className="break-words text-sm text-muted-foreground">{job}</p>}
                <Badge variant="secondary" className="capitalize">{profile.status}</Badge>
              </div>
            </div>
            <Input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={uploadPicture} />
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()} disabled={busy}>
              <Camera aria-hidden className="size-4" /> {upload.isPending ? "Uploading…" : "Change profile picture"}
            </Button>
            <div className="flex items-start gap-2 border-t pt-4">
              <Mail aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-muted-foreground">Sign-in email</p>
                <p className="mt-0.5 break-all text-sm">{profile.email}</p>
              </div>
            </div>
          </section>

          <section aria-labelledby="capacity" className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm sm:p-5">
            <h2 id="capacity" className="font-bold tracking-tight">Mentoring Capacity</h2>
            <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
              <div><dt className="text-muted-foreground">Max teams</dt><dd className="mt-0.5 text-lg font-bold tabular-nums">{profile.maxTeams}</dd></div>
              <div><dt className="text-muted-foreground">Active assignments</dt><dd className="mt-0.5 text-lg font-bold tabular-nums">{profile.assignments?.filter((assignment) => assignment.isActive).length ?? 0}</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">Contact the programme team to change your capacity.</p>
            <Button asChild variant="outline" size="sm"><Link href="/mentor/availability">Manage availability</Link></Button>
          </section>
        </div>

        <form className="min-w-0 space-y-5 rounded-2xl border bg-card p-4 shadow-sm sm:p-6" onSubmit={(event) => { event.preventDefault(); if (draft && !busy) void save(); }}>
          <h2 className="text-lg font-bold tracking-tight">Mentor Details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <Label htmlFor={draft ? "mentor-phone" : undefined}>Phone number</Label>
              {draft ? <Input id="mentor-phone" type="tel" value={draft.phone ?? ""} onChange={(event) => setDraft({ ...draft, phone: event.target.value })} /> :
                <p className="break-words text-sm text-muted-foreground">{profile.phone || "Not provided"}</p>}
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor={draft ? "mentor-linkedin" : undefined}>LinkedIn profile</Label>
              {draft ? <Input id="mentor-linkedin" inputMode="url" placeholder="https://www.linkedin.com/in/your-profile" value={draft.linkedinUrl ?? ""} onChange={(event) => setDraft({ ...draft, linkedinUrl: event.target.value })} /> :
                profile.linkedinUrl ? <a href={profile.linkedinUrl} target="_blank" rel="noopener noreferrer" className="flex items-start gap-2 break-all text-sm text-primary hover:underline"><ExternalLink aria-hidden className="mt-0.5 size-3.5 shrink-0" /> {profile.linkedinUrl}</a> :
                  <p className="text-sm text-muted-foreground">Not provided</p>}
            </div>
          </div>
          <div className="space-y-2 border-t pt-4">
            <Label htmlFor={draft ? "mentor-bio" : undefined}>Bio</Label>
            {draft ? <Textarea id="mentor-bio" rows={4} placeholder="Tell teams how you can help." value={draft.bio ?? ""} onChange={(event) => setDraft({ ...draft, bio: event.target.value })} /> :
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{profile.bio || "No bio provided"}</p>}
          </div>
          <div className="space-y-2 border-t pt-4">
            <Label htmlFor={draft ? "mentor-expertise" : undefined}>Areas of Expertise</Label>
            {draft && (
              <div className="flex gap-2">
                <Input id="mentor-expertise" placeholder="Add an area of expertise" value={skill} onChange={(event) => setSkill(event.target.value)} onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addExpertise();
                }} />
                <Button type="button" variant="outline" size="icon" aria-label="Add expertise" disabled={!skill.trim()} onClick={addExpertise}><Plus aria-hidden className="size-4" /></Button>
              </div>
            )}
            {expertise.length ? <ul className="flex flex-wrap gap-2">
              {expertise.map((item) => <li key={item} className="min-w-0 max-w-full">
                {draft ? <Button type="button" size="sm" variant="secondary" aria-label={`Remove ${item}`} className="h-auto max-w-full whitespace-normal break-words py-1.5" onClick={() => setDraft({ ...draft, expertise: expertise.filter((entry) => entry !== item) })}>
                  {item}<X aria-hidden className="size-3" />
                </Button> : <Badge variant="secondary" className="max-w-full whitespace-normal break-words">{item}</Badge>}
              </li>)}
            </ul> : <p className="text-sm text-muted-foreground">No expertise listed</p>}
          </div>

          {draft && (
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button type="button" variant="outline" disabled={busy} onClick={cancelEdit}>Cancel</Button>
              <Button type="submit" disabled={busy}>{update.isPending ? "Saving…" : "Save changes"}</Button>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

export default function MentorProfilePage() {
  return <ProtectedRoute portal="mentor"><MentorLayout><ProfileContent /></MentorLayout></ProtectedRoute>;
}
