"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { LinkSpinner } from "@/components/link-pending";
import { startNavigation } from "@/components/nav-progress";
import { NotificationBell } from "@/components/task-collab";
import {
  BarChart3,
  Bot,
  CalendarCheck,
  CalendarCog,
  Boxes,
  ChevronDown,
  Clock,
  Coins,
  Database,
  GitCompareArrows,
  LayoutGrid,
  ListChecks,
  ListTodo,
  FileSpreadsheet,
  Filter,
  History,
  MessagesSquare,
  NotebookPen,
  LogOut,
  Megaphone,
  Menu,
  Package,
  PanelLeft,
  PlugZap,
  Search,
  ShieldCheck,
  Store,
  Tags,
  Target,
  Receipt,
  ScrollText,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { cn, Logo, selectClass } from "@/components/ui";
import { MENU_DOCKED_COOKIE, isSectionOpen, loadPinned, savePinned, toggleSection, type NavSections } from "@/lib/nav-sections";
import type { AccessSummary, Perm } from "@/lib/rbac";

type Brand = { slug: string; name: string; countries: string[] };
type Item = { href: string; label: string; icon: React.ElementType; soon?: string; exact?: boolean; perm?: Perm };

const STROKE = 1.5;

export function Sidebar({
  brands,
  access,
  demo,
  signOut,
  demoUsers,
  switchDemoUser,
  initialDocked,
}: {
  /** Only the brands this person may see (filtered on the server). */
  brands: Brand[];
  access: AccessSummary;
  demo: boolean;
  signOut: () => Promise<void>;
  /** Dev-only sample users (demo mode). */
  demoUsers?: Array<{ id: string; label: string; active: boolean }>;
  switchDemoUser?: (form: FormData) => Promise<void>;
  /** Wide screens: keep the menu beside the page instead of behind the ☰ button. */
  initialDocked: boolean;
}) {
  const email = access.email;
  const isAdmin = access.admin;
  const perms = new Set(access.perms);
  const allowed = (i: Item) => !i.perm || perms.has(i.perm);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [docked, setDocked] = useState(initialDocked);
  const dock = (next: boolean) => {
    setDocked(next);
    setOpen(false);
    // A cookie, so the server lays the page out right on the first paint.
    document.cookie = `${MENU_DOCKED_COOKIE}=${next ? "1" : "0"}; path=/; max-age=31536000; samesite=lax`;
  };
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const [switching, startSwitch] = useTransition();
  const [pendingBrand, setPendingBrand] = useState<string | null>(null);
  const [sections, setSections] = useState<NavSections>({ pinned: [], closedHere: null });
  useEffect(() => {
    setOpen(false);
    // Moving to another page always shows where you are, even if you had closed that section.
    setSections((s) => (s.closedHere ? { ...s, closedHere: null } : s));
  }, [pathname]);
  // Read after mount: the server doesn't know what this browser has open.
  useEffect(() => setSections((s) => ({ ...s, pinned: loadPinned() })), []);

  const match = pathname.match(/^\/dashboard\/([^/]+)/);
  const current = brands.find((b) => b.slug === match?.[1]) ?? null;
  const slug = current?.slug ?? brands[0]?.slug;

  const home: Item[] = ([
    { href: "/dashboard", label: "All Brands", icon: BarChart3, exact: true },
    { href: "/tasks", label: "My Tasks", icon: ListTodo, perm: "tasks.view" },
    { href: "/team", label: "Team board", icon: MessagesSquare, perm: "tasks.view" },
    { href: "/me", label: "My Day", icon: CalendarCheck, perm: "hr.self" },
    { href: "/hr", label: "HR", icon: UserCheck, perm: "hr.manage" },
  ] as Item[]).filter(allowed);

  const groups: Array<{ label: string; items: Item[] }> = slug
    ? [
        {
          label: "Workspace",
          items: [
            { href: `/dashboard/${slug}`, label: "Overview", icon: LayoutGrid, exact: true, perm: "overview" },
            { href: `/dashboard/${slug}/reports`, label: "Reports", icon: FileSpreadsheet, perm: "reports" },
            { href: `/dashboard/${slug}/what-changed`, label: "What Changed", icon: GitCompareArrows, perm: "what_changed" },
            { href: `/dashboard/${slug}/goals`, label: "Goals", icon: Target, perm: "goals.view" },
          ],
        },
        {
          label: "Advertising",
          items: [
            { href: `/dashboard/${slug}/campaigns`, label: "Campaigns", icon: Megaphone, perm: "campaigns" },
            { href: `/dashboard/${slug}/search-terms`, label: "Search Terms", icon: Search, perm: "search_terms" },
            { href: `/dashboard/${slug}/hourly`, label: "Hourly", icon: Clock, perm: "hourly" },
          ],
        },
        {
          label: "Products & market",
          items: [
            { href: `/dashboard/${slug}/products`, label: "Products", icon: Package, perm: "products" },
            { href: `/dashboard/${slug}/funnel`, label: "Product funnel", icon: Filter, perm: "products" },
            { href: `/dashboard/${slug}/inventory`, label: "Stock & Prime", icon: Boxes, perm: "catalog_inventory" },
            { href: `/dashboard/${slug}/profit`, label: "Profit", icon: Coins, perm: "fees" },
            { href: `/dashboard/${slug}/fees`, label: "Amazon fees", icon: Receipt, perm: "fees" },
          ],
        },
        {
          label: "Work",
          items: [
            { href: `/dashboard/${slug}/meetings`, label: "Meetings", icon: MessagesSquare, perm: "meetings.view" },
            { href: `/dashboard/${slug}/tasks`, label: "Tasks", icon: ListTodo, perm: "tasks.view" },
            { href: `/dashboard/${slug}/actions`, label: "Action Log", icon: ListChecks, perm: "actions.view" },
            { href: `/dashboard/${slug}/changes`, label: "Change history", icon: History, perm: "actions.view" },
          ],
        },
      ]
        .map((g) => ({ ...g, items: (g.items as Item[]).filter(allowed) }))
        .filter((g) => g.items.length > 0)
    : [];

  // Settings are admin-only, except connecting your own Claude.
  const settings: Item[] = ([
    { href: "/settings/team", label: "Team", icon: Users, perm: "settings" as Perm },
    { href: "/settings/brands", label: "Brands", icon: Tags, perm: "settings" as Perm },
    { href: "/settings/connections", label: "Connections", icon: PlugZap, perm: "settings" as Perm },
    { href: "/settings/seller-central", label: "Seller Central", icon: Store, perm: "settings" as Perm },
    { href: "/settings/sync", label: "Data Sync", icon: Database, perm: "settings" as Perm },
    { href: "/settings/meetings", label: "Meeting capture", icon: NotebookPen, perm: "settings" as Perm },
    { href: "/settings/hr", label: "HR", icon: CalendarCog, perm: "hr.manage" as Perm },
    { href: "/settings/audit", label: "Audit log", icon: ScrollText, perm: "audit_log" as Perm },
    { href: "/settings/claude", label: "Claude connector", icon: Bot },
  ] as Item[]).filter(allowed);
  void isAdmin;

  const isActive = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

  const brandPicker = (
    <div className="relative">
      <select
        aria-label="Brand"
        value={switching && pendingBrand !== null ? pendingBrand : (current?.slug ?? "")}
        onChange={(e) => {
          const slug = e.target.value;
          setPendingBrand(slug);
          startNavigation();
          startSwitch(() => router.push(slug ? `/dashboard/${slug}` : "/dashboard"));
        }}
        aria-busy={switching}
        className={cn(selectClass, "font-semibold", switching && "border-brand text-muted")}
      >
        <option value="">All brands</option>
        {brands.map((b) => (
          <option key={b.slug} value={b.slug}>
            {b.name}
            {b.countries.length ? ` · ${b.countries.join(", ")}` : ""}
          </option>
        ))}
      </select>
      {switching && (
        <span className="pointer-events-none absolute top-1/2 right-9 flex -translate-y-1/2 items-center gap-1.5 text-xs font-bold text-brand-ink">
          <Loader2 className="size-3.5 animate-spin" strokeWidth={2} />
          Loading
        </span>
      )}
    </div>
  );

  const sectionProps = (label: string, items: Item[]) => {
    const active = items.some((i) => isActive(i.href, i.exact));
    return {
      label,
      active,
      open: isSectionOpen(sections, label, active),
      onToggle: () => {
        const next = toggleSection(sections, label, active);
        setSections(next);
        savePinned(next.pinned);
      },
    };
  };

  const nav = (
    <div className="flex h-full flex-col">
      <div className="relative px-5 pt-6 pb-5">
        <Link href="/dashboard" aria-label="AmzCentric OS home" className="inline-block">
          <Logo size="nav" />
        </Link>
        <button
          className="absolute top-5 right-2.5 rounded-lg p-1 text-muted hover:bg-surface"
          // Open over the page: close it. Kept beside the page: put it back behind the ☰ button.
          onClick={() => (open ? setOpen(false) : dock(false))}
          aria-label="Close menu"
          title="Close menu"
        >
          <X className="size-5" strokeWidth={STROKE} />
        </button>
      </div>

      <div className="px-4">
        <label className="block">
          <span className="mb-2 block px-3 text-[11px] font-bold tracking-[0.14em] text-faint uppercase">Brand</span>
          {brandPicker}
        </label>
      </div>

      <nav className="mt-5 flex-1 space-y-1 overflow-y-auto px-4 pb-6">
        <Section {...sectionProps("Home", home)}>
          {home.map((i) => (
            <NavItem key={i.href} {...i} active={isActive(i.href, i.exact)} />
          ))}
        </Section>
        {brands.length === 0 && (
          <p className="rounded-lg bg-surface px-3 py-2.5 text-xs text-muted">No brands assigned to you yet. Ask an admin to add you to a brand.</p>
        )}
        {groups.map((g) => (
          <Section key={g.label} {...sectionProps(g.label, g.items)}>
            {g.items.map((i) => (
              <NavItem key={i.href} {...i} active={isActive(i.href, i.exact)} />
            ))}
          </Section>
        ))}
        <Section {...sectionProps("Settings", settings)}>
          {settings.map((i) => (
            <NavItem key={i.href} {...i} active={isActive(i.href)} />
          ))}
        </Section>
      </nav>

      <div className="border-t border-line px-4 py-4">
        {!docked && (
          <button
            type="button"
            onClick={() => dock(true)}
            className="mb-3 hidden h-9 w-full items-center gap-3 rounded-lg px-3 text-xs font-semibold text-muted hover:bg-surface hover:text-ink lg:flex"
          >
            <PanelLeft className="size-4" strokeWidth={STROKE} />
            Keep menu open
          </button>
        )}
        {demo && <div className="mb-3 rounded-lg bg-gold-100 px-3 py-2 text-xs font-bold text-gold-800">Demo data: connect Supabase to go live</div>}
        {demo && demoUsers && switchDemoUser && (
          <form action={switchDemoUser} className="mb-3">
            <label className="block">
              <span className="mb-1 block px-1 text-[10px] font-bold tracking-[0.14em] text-faint uppercase">Dev · view as</span>
              <select
                name="user"
                aria-label="View as sample user"
                defaultValue={demoUsers.find((u) => u.active)?.id}
                onChange={(e) => e.currentTarget.form?.requestSubmit()}
                className={cn(selectClass, "h-9 text-xs")}
              >
                {demoUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>
          </form>
        )}
        <div className="flex items-center gap-3 px-1">
          <span className="inline-grid size-9 shrink-0 place-items-center rounded-full border border-line bg-white">
            <Image src="/brand/amzcentric-mark.png" alt="" width={168} height={154} className="h-[18px] w-auto" />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink-2" title={email}>
            {email}
          </span>
          {docked && perms.has("tasks.view") && (
            <span className="hidden lg:block">
              <NotificationBell desktop />
            </span>
          )}
          {!demo && (
            <Link href="/account/security" className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Two-step sign-in" title="Two-step sign-in">
              <ShieldCheck className="size-4" strokeWidth={STROKE} />
            </Link>
          )}
          {!demo && (
            <form action={signOut}>
              <button className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Sign out" title="Sign out">
                <LogOut className="size-4" strokeWidth={STROKE} />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* The layout reads data-docked to make room for the menu or for this bar. */}
      <div
        data-docked={docked}
        className={cn(
          "peer sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-line bg-surface/90 px-4 backdrop-blur",
          docked && "lg:hidden",
        )}
      >
        <button onClick={() => setOpen(true)} aria-label="Open menu" aria-expanded={open} title="Menu" className="rounded-lg p-2 text-ink hover:bg-canvas">
          <Menu className="size-5" strokeWidth={STROKE} />
        </button>
        <Link href="/dashboard" aria-label="AmzCentric OS home">
          <Logo size="sm" />
        </Link>
        <div className="ml-4 hidden w-60 lg:block">{brandPicker}</div>
        {perms.has("tasks.view") && (
          <div className="ml-auto">
            <span className="lg:hidden">
              <NotificationBell desktop={false} />
            </span>
            {!docked && (
              <span className="hidden lg:block">
                <NotificationBell desktop inTopBar />
              </span>
            )}
          </div>
        )}
      </div>
      {open && <div className="fixed inset-0 z-40 bg-navy-800/45 backdrop-blur-[4px]" onClick={() => setOpen(false)} />}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-[248px] overflow-hidden border-r border-line bg-canvas transition-[transform,visibility] duration-200",
          open ? "visible translate-x-0" : "invisible -translate-x-full",
          docked && "lg:visible lg:translate-x-0",
        )}
      >
        {nav}
      </aside>
    </>
  );
}

function Section({
  label,
  active,
  open,
  onToggle,
  children,
}: {
  label: string;
  /** The current page is in this section. */
  active: boolean;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const id = useId();
  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
        className={cn(
          "flex h-10 w-full items-center justify-between rounded-lg px-3 text-[11px] font-bold tracking-[0.14em] uppercase transition-colors hover:bg-surface hover:text-ink",
          active && !open ? "bg-brand-soft text-brand-ink" : "text-muted",
        )}
      >
        {label}
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} strokeWidth={STROKE} />
      </button>
      <div id={id} hidden={!open} className="space-y-0.5 pb-2">
        {children}
      </div>
    </div>
  );
}

function NavItem({ href, label, icon: Icon, active, soon }: Item & { active: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex h-10 items-center gap-3 rounded-lg px-3 text-sm font-semibold transition-colors",
        active ? "bg-brand-soft text-brand-ink" : "text-muted hover:bg-surface hover:text-ink",
      )}
    >
      <Icon className="size-[18px] shrink-0" strokeWidth={STROKE} />
      <span className="flex-1">{label}</span>
      {soon && <span className="rounded-pill bg-surface px-2 py-0.5 text-[10px] font-bold text-faint ring-1 ring-line">{soon}</span>}
      <LinkSpinner className="text-brand-ink" />
    </Link>
  );
}
