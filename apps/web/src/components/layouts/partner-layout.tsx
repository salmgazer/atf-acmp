"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useQueryClient } from "@tanstack/react-query";
import {
  Megaphone,
  LayoutDashboard,
  FileText,
  User,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  Sun,
  Moon,
  Monitor,
  Building2,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useUIStore } from "@/lib/stores";
import { signOut } from "@/lib/auth";
import { useAuthStore } from "@/lib/stores/auth-store";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuPortal,
} from "@/components/ui/dropdown-menu";

const navItems = [
  { icon: LayoutDashboard, label: "Dashboard", href: "/partners/dashboard" },
  { icon: Megaphone, label: "Announcements", href: "/partners/announcements" },
  { icon: FileText, label: "My Briefs", href: "/partners/briefs" },
  { icon: Users, label: "Teams", href: "/partners/teams" },
  { icon: Building2, label: "Profile", href: "/partners/profile" },
];

interface PartnerLayoutProps {
  children: React.ReactNode;
}

export function PartnerLayout({ children }: PartnerLayoutProps) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { sidebarCollapsed, toggleSidebarCollapse } = useUIStore();
  const { user } = useAuthStore();

  const handleLogout = async () => {
    // Clear all cached queries to prevent stale data on next login
    queryClient.clear();
    await signOut();
    router.push("/partners/login");
  };

  const brand = (
    <>
      <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} />
      <span className="min-w-0 text-lg font-bold tracking-tight">Partner Portal</span>
    </>
  );
  const renderNavigation = (collapsed: boolean, mobile = false) => (
    <nav aria-label="Partner navigation" className="space-y-1.5 px-3 py-4">
      {navItems.map(({ icon: Icon, href, label }) => {
        const active = pathname === href ? "page" : pathname.startsWith(`${href}/`) ? "location" : undefined;
        const link = (
          <Link href={href} aria-current={active} title={collapsed ? label : undefined} className={cn("portal-nav-link flex min-h-11 items-center gap-3 px-3 py-2.5", collapsed && "justify-center")}>
            <Icon aria-hidden className="size-5 shrink-0" />
            <span className={cn(collapsed && "sr-only")}>{label}</span>
          </Link>
        );
        return mobile ? <SheetClose key={href} asChild>{link}</SheetClose> : <div key={href}>{link}</div>;
      })}
    </nav>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <aside className={cn("hidden shrink-0 flex-col border-r border-border/70 bg-card motion-safe:transition-[width] motion-safe:duration-200 lg:flex", sidebarCollapsed ? "w-20" : "w-64")}>
        <div className={cn("flex border-b border-border/70 px-3", sidebarCollapsed ? "flex-col items-center gap-1 py-3" : "h-16 items-center justify-between gap-1")}>
          <Link href="/partners/dashboard" aria-label="Partner dashboard" className="flex min-w-0 items-center gap-2 rounded-md pl-1">
            {sidebarCollapsed ? <Image src="/logos/image_only/Brand-Mark_Red.png" alt="" width={32} height={32} /> : brand}
          </Link>
          <Button variant="ghost" size="icon" onClick={toggleSidebarCollapse} aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} className="shrink-0 text-muted-foreground">
            {sidebarCollapsed ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">{renderNavigation(sidebarCollapsed)}</div>
        <p className={cn("border-t border-border/70 py-3 text-xs text-muted-foreground", sidebarCollapsed ? "text-center" : "px-4")}>
          {sidebarCollapsed ? `v${process.env.APP_VERSION}` : `Version ${process.env.APP_VERSION}`}
        </p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border/70 bg-background px-3 sm:px-5 lg:px-8">
          <Sheet>
            <SheetTrigger asChild>
              <Button size="icon" variant="ghost" aria-label="Open navigation menu" className="lg:hidden"><Menu aria-hidden className="size-5" /></Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[min(85vw,18rem)] p-0 motion-reduce:animate-none">
              <SheetTitle className="flex h-16 items-center gap-2 border-b px-4">{brand}</SheetTitle>
              <SheetDescription className="sr-only">Partner portal pages</SheetDescription>
              {renderNavigation(false, true)}
            </SheetContent>
          </Sheet>
          <Link href="/partners/dashboard" className="flex min-w-0 items-center gap-2 lg:hidden">{brand}</Link>

          <div className="ml-auto flex min-w-0 items-center gap-2">
            {/* User menu dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button aria-label="Account menu" className="flex min-w-0 items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-white text-sm font-semibold">
                    {user?.firstName?.[0] || user?.email?.[0]?.toUpperCase() || "O"}
                  </div>
                  <div className="hidden min-w-0 max-w-36 text-left sm:block">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {user?.firstName || "Partner"}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Partner Portal
                    </p>
                  </div>
                  <ChevronDown className="h-4 w-4 text-muted-foreground hidden sm:block" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <div className="p-2 border-b border-border/50">
                  <p className="font-semibold text-sm">{user?.firstName}</p>
                  <p className="break-all text-xs text-muted-foreground">{user?.email}</p>
                </div>
                <DropdownMenuItem asChild>
                  <Link href="/partners/profile" className="flex items-center gap-2 cursor-pointer">
                    <User className="h-4 w-4" />
                    Profile
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger className="flex items-center gap-2 cursor-pointer">
                    {theme === "dark" ? (
                      <Moon className="h-4 w-4" />
                    ) : theme === "light" ? (
                      <Sun className="h-4 w-4" />
                    ) : (
                      <Monitor className="h-4 w-4" />
                    )}
                    Theme
                  </DropdownMenuSubTrigger>
                  <DropdownMenuPortal>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem
                        onClick={() => setTheme("light")}
                        className="flex items-center gap-2 cursor-pointer"
                      >
                        <Sun className="h-4 w-4" />
                        Light
                        {theme === "light" && <span className="ml-auto text-primary">&#10003;</span>}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setTheme("dark")}
                        className="flex items-center gap-2 cursor-pointer"
                      >
                        <Moon className="h-4 w-4" />
                        Dark
                        {theme === "dark" && <span className="ml-auto text-primary">&#10003;</span>}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setTheme("system")}
                        className="flex items-center gap-2 cursor-pointer"
                      >
                        <Monitor className="h-4 w-4" />
                        System
                        {theme === "system" && <span className="ml-auto text-primary">&#10003;</span>}
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuPortal>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem 
                  onClick={handleLogout}
                  className="flex items-center gap-2 text-destructive focus:text-destructive cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                  Logout
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Page content - scrollable */}
        <main className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[96rem] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
