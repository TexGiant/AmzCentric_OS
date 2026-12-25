/** Which sidebar dropdowns are open. The section holding the current page opens by itself. */
export type NavSections = {
  /** Sections the person opened; remembered in the browser. */
  pinned: string[];
  /** The current page's section, if the person closed it while on that page. */
  closedHere: string | null;
};

/** "1" when the person keeps the menu beside the page on wide screens; otherwise it sits behind ☰. */
export const MENU_DOCKED_COOKIE = "amz_menu_docked";

const NAV_PINNED_KEY = "nav-open-sections";

export function isSectionOpen(s: NavSections, label: string, active: boolean): boolean {
  return active ? s.closedHere !== label : s.pinned.includes(label);
}

export function toggleSection(s: NavSections, label: string, active: boolean): NavSections {
  const others = s.pinned.filter((l) => l !== label);
  if (isSectionOpen(s, label, active)) return { pinned: others, closedHere: active ? label : s.closedHere };
  return { pinned: [...others, label], closedHere: active ? null : s.closedHere };
}

/** Browser storage can hold anything, so an unreadable value counts as nothing open. */
export function parsePinned(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

// A browser can block storage. The dropdowns still work then; they just aren't remembered.
export function loadPinned(): string[] {
  try {
    return parsePinned(localStorage.getItem(NAV_PINNED_KEY));
  } catch (e) {
    console.warn("Couldn't read the open sidebar sections", e);
    return [];
  }
}

export function savePinned(pinned: string[]): void {
  try {
    localStorage.setItem(NAV_PINNED_KEY, JSON.stringify(pinned));
  } catch (e) {
    console.warn("Couldn't save the open sidebar sections", e);
  }
}
