"use client";

import { useEffect } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useQueryClient } from "@tanstack/react-query";
import {
  BarChart3, Bell, Bot, Building2, Check, ChevronDown, ClipboardCheck, FileText, GraduationCap, Layers,
  LayoutDashboard, LogOut, Megaphone, Menu, MessageSquare, Monitor, Moon, PanelLeftClose,
  PanelLeftOpen, ScrollText, Shield, Sun, Trophy, User, UserCog, Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useCohorts } from "@/lib/api/hooks/use-cohorts";
import { useNotificationCount } from "@/lib/api/hooks/use-notifications";
import { signOut } from "@/lib/auth";
import { canAccessStaffPage } from "@/lib/auth/staff-permissions";
import { useChatContext } from "@/lib/contexts/chat-context";
import { useUIStore, useStaffCohortStore } from "@/lib/stores";
import { useAuthStore } from "@/lib/stores/auth-store";
import { cn } from "@/lib/utils";

const navSections = [
  { title: "Overview", items: [
    { icon: LayoutDashboard, label: "Dashboard", href: "/staff/dashboard" },
    { icon: BarChart3, label: "Analytics & Reports", href: "/staff/reports" },
    { icon: Layers, label: "Cohorts", href: "/staff/cohorts" },
    { icon: Users, label: "Teams", href: "/staff/teams" },
    { icon: ClipboardCheck, label: "Submissions Review", href: "/staff/submissions/review" },
    { icon: Bot, label: "Evaluations", href: "/staff/evaluations" },
    { icon: Trophy, label: "Leaderboard", href: "/staff/leaderboard" },
    { icon: FileText, label: "Briefs", href: "/staff/briefs" },
    { icon: MessageSquare, label: "Chat", href: "/staff/chat" },
    { icon: Megaphone, label: "Announcements", href: "/staff/announcements" },
  ] },
  { title: "Management", items: [
    { icon: UserCog, label: "Participants", href: "/staff/participants" },
    { icon: GraduationCap, label: "Mentors", href: "/staff/mentors" },
    { icon: Building2, label: "Partners", href: "/staff/partners" },
    { icon: Shield, label: "Staff", href: "/staff/staff" },
  ] },
  { title: "Settings", items: [{ icon: ScrollText, label: "Audit Logs", href: "/staff/audit-logs" }] },
];

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export function StaffLayout({ children, noPadding = false }: { children: React.ReactNode; noPadding?: boolean }) {
  const pathname = usePathname();
  const sectionPath = pathname === "/staff/matching"
    ? "/staff/teams"
    : pathname.startsWith("/staff/submissions/proposals/") ? "/staff/submissions/review" : pathname;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { sidebarCollapsed, toggleSidebarCollapse } = useUIStore();
  const user = useAuthStore((state) => state.user);
  const { totalUnreadCount } = useChatContext();
  const { data: notificationCount } = useNotificationCount();
  const { globalCohort, globalCohortId, cohorts, setCohorts, setGlobalCohortById, initializeGlobalCohort } = useStaffCohortStore();
  const { data: cohortsData, isLoading: cohortsLoading, isError: cohortsError, refetch: refetchCohorts } = useCohorts({ limit: 100 });
  const unread = notificationCount?.unread ?? 0;
  const displayName = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "Staff";
  const initials = user?.firstName?.[0] || user?.email?.[0]?.toUpperCase() || "S";

  useEffect(() => {
    if (cohortsData?.data && cohortsData.data.length > 0) {
      setCohorts(cohortsData.data.map(({ id, name }) => ({ id, name })));
      initializeGlobalCohort();
    }
  }, [cohortsData, setCohorts, initializeGlobalCohort]);

  async function handleLogout() {
    queryClient.clear();
    await signOut();
    router.push("/staff/login");
  }

  function renderCohortSelector(collapsed: boolean) {
    const label = globalCohort?.name || "Select cohort";
    if (collapsed) {
      return (
        <div className="flex justify-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="outline" aria-label={`Select cohort, ${label}`} title={label}>
                <Layers aria-hidden className="size-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className="w-60">
              {cohorts.map((cohort) => (
                <DropdownMenuItem key={cohort.id} onSelect={() => setGlobalCohortById(cohort.id)}>
                  <span className="min-w-0 break-words">{cohort.name}</span>
                  {globalCohortId === cohort.id && <Check aria-label="Selected" className="ml-auto size-4 shrink-0 text-primary" />}
                </DropdownMenuItem>
              ))}
              {!cohorts.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">{cohortsLoading ? "Loading cohorts…" : "No cohorts found"}</p>}
              {cohortsError && <DropdownMenuItem onSelect={() => void refetchCohorts()}>Retry loading cohorts</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    }

    return (
      <div className="space-y-1.5">
        <p className="portal-nav-heading px-1">Cohort</p>
        <Select value={globalCohortId ?? ""} onValueChange={setGlobalCohortById} disabled={!cohorts.length}>
          <SelectTrigger aria-label="Select cohort" title={label} className="h-10 w-full min-w-0 border-border bg-background font-semibold text-sidebar-foreground">
            <SelectValue placeholder={cohortsLoading ? "Loading cohorts…" : "Select cohort"} />
          </SelectTrigger>
          <SelectContent className="max-w-[min(85vw,22rem)]">
            {cohorts.map((cohort) => <SelectItem key={cohort.id} value={cohort.id} className="whitespace-normal">{cohort.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {cohortsError && <Button variant="ghost" size="sm" onClick={() => void refetchCohorts()}>Retry loading cohorts</Button>}
      </div>
    );
  }

  function renderNavigation(collapsed: boolean, mobile = false) {
    return (
      <nav aria-label="Portal navigation" className="space-y-4 px-3 py-4">
        {renderCohortSelector(collapsed)}
        {navSections.map(({ title, items }) => {
          const allowed = items.filter((item) => canAccessStaffPage(user?.role, item.href));
          if (!allowed.length) return null;
          return (
            <div role="group" aria-label={title} key={title} className="space-y-0.5">
              {!collapsed && <p className="portal-nav-heading px-3 pb-1">{title}</p>}
              {allowed.map(({ icon: Icon, href, label }) => {
                const count = href === "/staff/chat" ? totalUnreadCount : 0;
                const current = pathname === href ? "page" : sectionPath === href || sectionPath.startsWith(`${href}/`) ? "location" : undefined;
                const link = (
                  <Link href={href} aria-current={current} title={collapsed ? label : undefined} className={cn("portal-nav-link flex min-h-10 items-center gap-2.5 px-3 py-2", collapsed && "justify-center")}>
                    <span className="relative shrink-0">
                      <Icon aria-hidden className="size-4.5" />
                      {collapsed && count > 0 && <span className="absolute -right-2 -top-1.5 rounded-full bg-primary px-1 text-[0.625rem] text-primary-foreground">{count > 9 ? "9+" : count}</span>}
                    </span>
                    <span className={cn("flex-1", collapsed && "sr-only")}>{label}</span>
                    {!collapsed && count > 0 && <span aria-label={`${count} unread`} className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{count > 99 ? "99+" : count}</span>}
                  </Link>
                );
                return mobile ? <SheetClose key={href} asChild>{link}</SheetClose> : <div key={href}>{link}</div>;
              })}
            </div>
          );
        })}
      </nav>
    );
  }

  const brand = (
    <>
      <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} />
      <span className="text-lg font-bold tracking-tight">ACMP</span>
    </>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside className={cn("hidden shrink-0 flex-col border-r border-border/70 bg-card motion-safe:transition-[width] motion-safe:duration-200 lg:flex", sidebarCollapsed ? "w-20" : "w-64")}>
        <div className={cn("flex shrink-0 border-b border-border/70 px-3", sidebarCollapsed ? "flex-col items-center gap-1 py-3" : "h-16 items-center justify-between gap-2")}>
          <Link href="/staff/dashboard" aria-label="ACMP dashboard" className="flex min-w-0 items-center gap-2 pl-1">
            {sidebarCollapsed ? <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} /> : brand}
          </Link>
          <Button variant="ghost" size="icon" aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={toggleSidebarCollapse} className="shrink-0 text-muted-foreground">
            {sidebarCollapsed ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{renderNavigation(sidebarCollapsed)}</div>
        <p className={cn("border-t border-border/70 py-3 text-xs text-muted-foreground", sidebarCollapsed ? "text-center" : "px-4")}>
          {sidebarCollapsed ? `v${process.env.APP_VERSION}` : `Version ${process.env.APP_VERSION}`}
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-30 flex h-16 shrink-0 items-center gap-2 border-b border-border/70 bg-background px-3 sm:px-5 lg:px-8">
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Open navigation menu" className="lg:hidden"><Menu aria-hidden className="size-5" /></Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-[min(88vw,19rem)] flex-col gap-0 overflow-y-auto p-0 motion-reduce:animate-none">
              <SheetTitle className="flex h-16 shrink-0 items-center gap-2 border-b px-4">{brand}</SheetTitle>
              <SheetDescription className="sr-only">Staff navigation and cohort selector</SheetDescription>
              {renderNavigation(false, true)}
            </SheetContent>
          </Sheet>
          <Link href="/staff/dashboard" aria-label="ACMP dashboard" className="flex shrink-0 items-center gap-2 lg:hidden">{brand}</Link>
          {globalCohort && <span className="hidden min-w-0 truncate text-sm font-medium text-muted-foreground sm:block" title={globalCohort.name}>{globalCohort.name}</span>}

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <Button asChild variant="ghost" size="icon" className="relative">
              <Link href="/staff/notifications" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} aria-current={pathname === "/staff/notifications" ? "page" : undefined}>
                <Bell aria-hidden className="size-5 text-muted-foreground" />
                {unread > 0 && <span aria-hidden className="absolute right-0 top-0 grid size-4 place-items-center rounded-full bg-primary text-[0.625rem] text-primary-foreground">{unread > 9 ? "9+" : unread}</span>}
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label="Account menu" className="flex items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{initials}</span>
                  <span className="hidden min-w-0 max-w-40 sm:block">
                    <span className="block truncate text-sm font-semibold">{displayName}</span>
                    <span className="block truncate text-xs capitalize text-muted-foreground">{user?.role?.replaceAll("_", " ") || "Staff"}</span>
                  </span>
                  <ChevronDown aria-hidden className="hidden size-4 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <div className="space-y-0.5 px-2 py-2">
                  <p className="break-words text-sm font-semibold">{displayName}</p>
                  <p className="break-all text-xs text-muted-foreground">{user?.email}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><Link href="/staff/profile"><User aria-hidden className="size-4" /> Profile</Link></DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger><Monitor aria-hidden className="mr-2 size-4" /> Theme</DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent>
                      {themes.map(({ value, label, icon: Icon }) => (
                        <DropdownMenuItem key={value} onSelect={() => setTheme(value)}>
                          <Icon aria-hidden className="size-4" /> {label}
                          {theme === value && <Check aria-label="Selected" className="ml-auto size-4 text-primary" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void handleLogout()} className="text-destructive focus:text-destructive"><LogOut aria-hidden className="size-4" /> Log out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className={cn("staff-content min-h-0 min-w-0 flex-1", noPadding ? "overflow-hidden" : "overflow-y-auto px-4 py-5 sm:px-6 sm:py-7 lg:px-8")}>{children}</main>
      </div>
    </div>
  );
}
