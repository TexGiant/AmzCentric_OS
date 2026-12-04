import "server-only";
import { ROLE_LABELS, ROLES, assignableEmails, type Access } from "@/lib/rbac";
import { collabStore } from "@/lib/tasks/collab";
import { displayName, type Person } from "@/lib/tasks/notify-rules";

export type TeamOption = { email: string; name: string; role: string };

const roleLabel = (p: Person) => {
  const r = ROLES.find((x) => p.roles.includes(x));
  return r ? ROLE_LABELS[r] : "Teammate";
};

export const toOption = (p: Person, people: Person[]): TeamOption => ({ email: p.email.toLowerCase(), name: displayName(p.email, people), role: roleLabel(p) });

/**
 * For a brand: who this person may assign tasks to (admins: everyone on the brand; brand
 * managers: themselves and their direct reports; others: themselves), and everyone on the brand
 * with names (for @mentions and showing names).
 */
export async function brandTeam(a: Access, brand: string): Promise<{ assignable: TeamOption[]; people: Person[] }> {
  const people = await collabStore().people(brand);
  return { assignable: assignableOptions(a, people), people };
}

/** The ones among `people` (a brand's team) this person may assign to; themselves first. */
export function assignableOptions(a: Access, people: Person[]): TeamOption[] {
  const allowed = new Set(assignableEmails(a, people.map((p) => p.email)));
  return people
    .filter((p) => allowed.has(p.email.toLowerCase()))
    .map((p) => toOption(p, people))
    .sort((x, y) => (x.email === a.email ? -1 : y.email === a.email ? 1 : x.name.localeCompare(y.name)));
}
