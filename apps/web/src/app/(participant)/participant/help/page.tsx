"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, CircleHelp, MessageSquare, Search } from "lucide-react";
import { ParticipantLayout } from "@/components/layouts";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { ParticipantPageHeader, ParticipantPageState } from "@/components/participants/participant-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

const topics = [
  {
    title: "Getting started",
    items: [
      ["How do I update my profile?", "Open Profile to update your details, matching preferences, and skills. Contact ATF to correct locked information such as your name, education, phone number, or sign-in email.", "/participant/profile", "Open profile"],
      ["How do I join or create a team?", "Open Team to create a team, enter an invite code, or browse teams that are recruiting. Teams register with 3 to 5 confirmed members and must meet the programme’s eligibility rules.", "/participant/team", "Go to teams"],
    ],
  },
  {
    title: "Briefs and collaboration",
    items: [
      ["How does my team choose a problem?", "Rank eligible partner briefs and wait for ATF to assign one, or have your team lead submit your own problem statement for review. The stage moves forward after the team is registered and has an approved brief.", "/participant/briefs", "Browse briefs"],
      ["How can I contact my team or book a mentor?", "Use the team conversation in Chat to coordinate. Your team can access mentors after its proposal is approved.", "/participant/chat", "Open chat"],
    ],
  },
  {
    title: "Submissions and deadlines",
    items: [
      ["Where are my team’s deadlines?", "Open Submissions to see the date, countdown, and requirements for your current stage. In cohorts with team-level deadlines, the countdown for a future stage starts when the preceding requirement is met.", "/participant/submissions", "View stages"],
      ["Can my team request more time?", "The team lead can request an extension for an eligible stage during its final 48 hours or after the deadline. ATF reviews the reason and the number of extra days requested.", "/participant/submissions", "View deadline requests"],
      ["What do I upload for the warmup and final MVP?", "For the warmup, submit a public GitHub repository and the deployed web app URL. For the final MVP, use your linked repository and upload an MP4 demo, PowerPoint slides, and any supporting documents.", "/participant/submissions", "View submission requirements"],
    ],
  },
  {
    title: "Evaluation and results",
    items: [
      ["Where do I find my feedback?", "View the relevant stage on Submissions to see available decisions, feedback, and any changes requested. Overall rankings appear on the Leaderboard when ATF publishes them.", "/participant/submissions", "View feedback"],
      ["Where can I download my certificate?", "Open Certificates to download a Build Challenge certificate once ATF issues it. Your learning programme certificate is handled by the learning platform.", "/participant/certificates", "Open certificates"],
    ],
  },
];

function HelpContent() {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const results = topics.map(topic => ({
    ...topic,
    items: topic.items.filter(([question, answer]) => `${topic.title} ${question} ${answer}`.toLowerCase().includes(query)),
  })).filter(topic => topic.items.length);

  return (
    <div className="space-y-5 pb-6 sm:space-y-6">
      <ParticipantPageHeader
        title="Help & Support"
        description="Find answers about your team, submissions, and the Build Challenge."
        action={<Button asChild variant="outline" className="lg:hidden">
          <Link href="/participant/chat?channel=technical-help"><MessageSquare aria-hidden /> Open Technical Help</Link>
        </Button>}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2.4fr)_minmax(13rem,1fr)] lg:gap-5">
        <div className="min-w-0 space-y-4">
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={event => setSearch(event.target.value)} type="search" aria-label="Search help topics" placeholder="Search help topics" className="h-11 pl-9" />
          </div>
          {!results.length && <ParticipantPageState icon={CircleHelp} title="No matching questions" description="Try searching for a shorter term, such as team or deadline." />}
          {results.map(topic => (
            <section key={topic.title} aria-label={topic.title} className="rounded-2xl border bg-card px-4 py-3 shadow-sm sm:px-5">
              <h2 className="pb-1 pt-1 text-base font-bold tracking-tight">{topic.title}</h2>
              <Accordion type="single" collapsible>
                {topic.items.map(([question, answer, href, link]) => (
                  <AccordionItem key={question} value={question}>
                    <AccordionTrigger className="text-left text-sm">{question}</AccordionTrigger>
                    <AccordionContent className="space-y-2 text-sm leading-relaxed text-muted-foreground">
                      <p>{answer}</p>
                      <Link href={href} className="inline-flex items-center gap-1.5 font-semibold text-sidebar-accent-foreground hover:underline">{link}<ArrowRight aria-hidden className="size-3.5" /></Link>
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </section>
          ))}
        </div>
        <aside className="hidden space-y-3 rounded-2xl border border-primary/20 bg-sidebar-accent/35 p-4 sm:p-5 lg:block">
          <span className="grid size-9 place-items-center rounded-lg bg-sidebar-accent text-sidebar-accent-foreground"><MessageSquare aria-hidden className="size-4" /></span>
          <h2 className="font-bold tracking-tight">Technical help</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">Ask a question in the Technical Help chat.</p>
          <Button asChild variant="outline"><Link href="/participant/chat?channel=technical-help">Open Technical Help <ArrowRight aria-hidden /></Link></Button>
        </aside>
      </div>
    </div>
  );
}

export default function HelpPage() {
  return <ProtectedRoute portal="participant"><ParticipantLayout><HelpContent /></ParticipantLayout></ProtectedRoute>;
}
