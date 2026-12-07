import Link from "next/link";
import { redirect } from "next/navigation";
import { MessagesSquare, Users } from "lucide-react";
import { Card, Empty, PageHeader } from "@/components/ui";
import { requireAccess } from "@/lib/access";
import { can } from "@/lib/rbac";
import { myBoards } from "@/lib/team/service";

/** Your team board; admins (and anyone on more than one) pick from the list. */
export default async function TeamIndexPage() {
  const a = await requireAccess();
  const boards = await myBoards(a);
  if (boards.length === 1) redirect(`/team/${boards[0].teamId}`);
  return (
    <>
      <PageHeader eyebrow="Team" title="Team boards" subtitle="One board per brand manager and the people who report to them: chat, the team meeting link, and meeting notes that become tasks." />
      {boards.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {boards.map((b) => (
            <Link key={b.teamId} href={`/team/${b.teamId}`}>
              <Card className="flex items-center gap-4 p-5 transition-colors hover:border-brand">
                <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand-ink">
                  <MessagesSquare className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-bold text-ink">{b.name}</span>
                  <span className="text-xs text-muted">
                    {b.size} {b.size === 1 ? "person" : "people"}
                  </span>
                </span>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card>
          <Empty icon={<Users className="size-5" />} title="You're not on a team board yet">
            Boards are made from Settings → Team: each brand manager gets one, with everyone whose “Reports to” is them.{" "}
            {can(a, "settings") ? "Set “Reports to” for your team there." : "Ask an admin to set who you report to."}
          </Empty>
        </Card>
      )}
    </>
  );
}
