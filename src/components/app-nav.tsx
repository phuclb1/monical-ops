"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  CalendarDays,
  ChefHat,
  ClipboardList,
  DoorOpen,
  FileText,
  Handshake,
  Menu,
  ShieldAlert,
  TimerReset,
  Users,
  BarChart3,
  ScrollText,
  ConciergeBell,
  BedDouble,
  BookMarked,
  BookOpen,
  Tag,
  Sparkles,
  Wallet,
  LayoutDashboard,
  SearchCheck,
  Settings,
} from "lucide-react";
import clsx from "clsx";
import { PRIMARY_NAV, type NavLink, type SidebarModel } from "@/lib/nav";

const ICONS: Record<string, typeof CalendarDays> = {
  "/": LayoutDashboard,
  "/today": CalendarDays,
  "/tasks": ClipboardList,
  "/rooms": DoorOpen,
  "/handover": Handshake,
  "/more": Menu,
  "/reception": ConciergeBell,
  "/sales": BedDouble,
  "/sales/bookings": BookMarked,
  "/sales/extras": Sparkles,
  "/reports/sales": Wallet,
  "/accounting": Wallet,
  "/owner": Wallet,
  "/owner/guests": Users,
  "/kitchen": ChefHat,
  "/kitchen/forecast": ChefHat,
  "/shifts": TimerReset,
  "/forms": FileText,
  "/incidents": ShieldAlert,
  "/reports": BarChart3,
  "/reports/ota": BarChart3,
  "/reports/ledger": BookOpen,
  "/control": ShieldAlert,
  "/audit": ScrollText,
  "/staff": Users,
  "/roster": CalendarDays,
  "/rooms/manage": Tag,
  "/notifications": Bell,
  "/kiem-tra-phong": SearchCheck,
  "/settings": Settings,
};

function navActive(path: string, href: string, others: string[]) {
  if (path === href) return true;
  if (!path.startsWith(`${href}/`)) return false;
  return !others.some((other) => other !== href && other.length > href.length && (path === other || path.startsWith(`${other}/`)));
}

function linkActive(path: string, item: NavLink, hrefs: string[]) {
  if (navActive(path, item.href, hrefs)) return true;
  return (item.match ?? []).some((root) => path === root || path.startsWith(`${root}/`));
}

export function BottomNav({ items = PRIMARY_NAV }: { items?: readonly { href: string; label: string }[] }) {
  const path = usePathname();
  const hrefs = items.map((item) => item.href);
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[#fffdf8] pb-[env(safe-area-inset-bottom)] md:hidden">
      <ul
        className={clsx(
          "mx-auto grid max-w-md px-1 pt-1",
          items.length <= 2
            ? "grid-cols-2"
            : items.length === 3
              ? "grid-cols-3"
              : items.length === 4
                ? "grid-cols-4"
                : items.length === 5
                  ? "grid-cols-5"
                  : "grid-cols-6",
        )}
      >
        {items.map((item) => {
          const active = navActive(path, item.href, hrefs);
          const Icon = ICONS[item.href] ?? Menu;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                prefetch
                className={clsx(
                  "flex h-14 min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[12px] font-semibold",
                  active ? "text-burgundy" : "text-[#8a7a72]",
                )}
              >
                <Icon size={22} strokeWidth={active ? 2.4 : 1.8} />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function SideLinks({ items, hrefs, path }: { items: NavLink[]; hrefs: string[]; path: string }) {
  return items.map((item) => {
    const active = linkActive(path, item, hrefs);
    const Icon = ICONS[item.href] ?? Menu;
    return (
      <Link
        key={item.href}
        href={item.href}
        prefetch
        className={clsx(
          "flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-semibold",
          active ? "bg-burgundy text-cream" : "text-[#3d2a2a] hover:bg-white",
        )}
      >
        <Icon size={18} />
        {item.label}
      </Link>
    );
  });
}

export function SideNav({ model }: { model: SidebarModel }) {
  const path = usePathname();
  const hrefs = [
    ...model.blocks.flatMap((block) => block.items.map((item) => item.href)),
    ...model.footer.map((item) => item.href),
  ];
  return (
    <nav className="flex min-h-0 flex-1 flex-col px-3 py-3">
      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {model.blocks.map((block, index) =>
          block.kind === "links" ? (
            <SideLinks key={`links-${index}`} items={block.items} hrefs={hrefs} path={path} />
          ) : (
            <div key={block.label}>
              <p className="mt-3 px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-[#8a7a72]">{block.label}</p>
              <div className="flex flex-col gap-1">
                <SideLinks items={block.items} hrefs={hrefs} path={path} />
              </div>
            </div>
          ),
        )}
      </div>
      {model.footer.length ? (
        <div className="border-t border-line pt-3">
          <div className="flex flex-col gap-1">
            <SideLinks items={model.footer} hrefs={hrefs} path={path} />
          </div>
        </div>
      ) : null}
    </nav>
  );
}
