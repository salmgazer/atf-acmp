"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, Check, ChevronDown, Clock3, Home, LogOut, Megaphone, Menu, MessageSquare, Monitor, Moon, Sun, User, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useNotificationCount } from "@/lib/api/hooks/use-notifications";
import { useChatContext } from "@/lib/contexts/chat-context";
import { signOut } from "@/lib/auth";
import { useAuthStore } from "@/lib/stores/auth-store";
import { cn } from "@/lib/utils";

const navItems = [
  { icon: Home, label: "Dashboard", shortLabel: "Home", href: "/mentor/dashboard" },
  { icon: Megaphone, label: "Announcements", shortLabel: "Updates", href: "/mentor/announcements" },
  { icon: Users, label: "Teams", shortLabel: "Teams", href: "/mentor/teams" },
  { icon: CalendarDays, label: "Calendar", shortLabel: "Calendar", href: "/mentor/calendar" },
  { icon: Clock3, label: "Availability", shortLabel: "Hours", href: "/mentor/availability" },
  { icon: MessageSquare, label: "Chat", shortLabel: "Chat", href: "/mentor/chat" },
];

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
];

export function MentorLayout({ children, noPadding }: { children: React.ReactNode; noPadding?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { data: countData } = useNotificationCount();
  const { totalUnreadCount } = useChatContext();
  const user = useAuthStore((state) => state.user);
  const unreadCount = countData?.unread ?? (countData as { data?: { unread?: number } } | undefined)?.data?.unread ?? 0;
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "Mentor";
  const initials = user?.firstName?.[0] || user?.email?.[0]?.toUpperCase() || "M";

  async function handleLogout() {
    queryClient.clear();
    await signOut();
    router.push("/mentor/login");
  }

  const brand = (
    <>
      <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} />
      <span className="truncate font-bold tracking-tight sm:text-lg">Mentor Portal</span>
    </>
  );

  function getCurrentPage(href: string) {
    if (pathname === href) return "page";
    if (pathname.startsWith(`${href}/`)) return "location";
    return undefined;
  }

  function renderNavigation(mobile = false) {
    return (
      <nav aria-label="Portal navigation" className="space-y-1.5 px-3 py-4">
        {navItems.map(({ icon: Icon, href, label }) => {
          const unread = label === "Chat" ? totalUnreadCount : 0;
          const link = (
            <Link href={href} aria-current={getCurrentPage(href)} className="portal-nav-link flex min-h-11 items-center gap-3 px-3 py-2.5">
              <Icon aria-hidden className="size-5 shrink-0" />
              <span className="flex-1">{label}</span>
              {unread > 0 && <span aria-label={`${unread} unread`} className="rounded-full bg-primary px-1.5 py-0.5 text-xs text-primary-foreground">{unread > 99 ? "99+" : unread}</span>}
            </Link>
          );
          return mobile ? <SheetClose key={href} asChild>{link}</SheetClose> : <div key={href}>{link}</div>;
        })}
      </nav>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border/70 bg-card md:flex lg:w-64">
        <div className="flex h-16 shrink-0 items-center border-b border-border/70 px-4">
          <Link href="/mentor/dashboard" className="flex min-w-0 items-center gap-2.5">{brand}</Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{renderNavigation()}</div>
        <p className="border-t border-border/70 px-4 py-3 text-xs text-muted-foreground">Version {process.env.APP_VERSION}</p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-30 flex h-16 shrink-0 items-center gap-1 border-b border-border/70 bg-background px-2 sm:gap-3 sm:px-5 lg:px-8">
          <Sheet>
            <SheetTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="Open navigation menu" className="md:hidden"><Menu aria-hidden className="size-5" /></Button>
            </SheetTrigger>
            <SheetContent side="left" className="flex w-[min(85vw,18rem)] flex-col gap-0 overflow-y-auto p-0 motion-reduce:animate-none">
              <SheetTitle className="flex h-16 shrink-0 items-center gap-2 border-b px-4">{brand}</SheetTitle>
              <SheetDescription className="sr-only">Mentor portal pages</SheetDescription>
              {renderNavigation(true)}
            </SheetContent>
          </Sheet>
          <Link href="/mentor/dashboard" className="flex min-w-0 items-center gap-1.5 md:hidden">{brand}</Link>

          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <Button size="icon" variant="ghost" asChild className="relative">
              <Link href="/mentor/notifications" aria-current={getCurrentPage("/mentor/notifications")} aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}>
                <Bell aria-hidden className="size-5 text-muted-foreground" />
                {unreadCount > 0 && <span aria-hidden className="absolute right-0 top-0 grid size-4 place-items-center rounded-full bg-primary text-[0.625rem] text-primary-foreground">{unreadCount > 9 ? "9+" : unreadCount}</span>}
              </Link>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label="Account menu" className="flex items-center gap-2 rounded-xl p-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{initials}</span>
                  <span className="hidden max-w-36 truncate text-sm font-semibold sm:block">{fullName}</span>
                  <ChevronDown aria-hidden className="hidden size-4 text-muted-foreground sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <div className="space-y-0.5 px-2 py-2">
                  <p className="break-words text-sm font-semibold">{fullName}</p>
                  <p className="break-all text-xs text-muted-foreground">{user?.email}</p>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><Link href="/mentor/profile"><User aria-hidden className="size-4" /> Profile</Link></DropdownMenuItem>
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
                <DropdownMenuItem onSelect={() => void handleLogout()} className="text-destructive focus:text-destructive">
                  <LogOut aria-hidden className="size-4" /> Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className={cn("min-h-0 min-w-0 flex-1", noPadding ? "overflow-hidden" : "overflow-y-auto")}>
          <div className={noPadding ? "h-full" : "mx-auto w-full max-w-[96rem] px-4 py-5 sm:px-6 sm:py-7 lg:px-8"}>{children}</div>
        </main>

        <nav aria-label="Quick navigation" className="z-30 shrink-0 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
          <div className="grid grid-cols-6 gap-px px-1 py-1.5">
            {navItems.map(({ icon: Icon, href, label, shortLabel }) => (
              <Link key={href} href={href} aria-current={getCurrentPage(href)} aria-label={label === "Chat" && totalUnreadCount > 0 ? `Chat, ${totalUnreadCount} unread` : label} className="portal-nav-tab flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-[0.6875rem] leading-tight">
                <span className="relative">
                  <Icon aria-hidden className="size-4" />
                  {label === "Chat" && totalUnreadCount > 0 && <span aria-label={`${totalUnreadCount} unread`} className="absolute -right-2 -top-1 rounded-full bg-primary px-1 text-[0.5625rem] text-primary-foreground">{totalUnreadCount > 99 ? "99+" : totalUnreadCount}</span>}
                </span>
                {shortLabel}
              </Link>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
