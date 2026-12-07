import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { canSeeBrand } from "@/lib/rbac";
import { collabStore } from "@/lib/tasks/collab";

/*
 * The bell. GET → your latest notifications and unread count (polled by the open app).
 * POST {"ids": [...]} or {"all": true} → mark them read. Signed-in users, own rows only.
 */

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const a = await getAccess();
  if (!a) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const store = collabStore();
    const [list, unread] = await Promise.all([store.listNotifications(a.email, 30), store.unreadCount(a.email)]);
    // Brands they've since lost access to drop out of the list.
    const items = list
      .filter((n) => !n.brandSlug || canSeeBrand(a, n.brandSlug))
      .map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, taskId: n.taskId, link: n.link, createdAt: n.createdAt, read: Boolean(n.readAt) }));
    return NextResponse.json({ unread, items }, { headers: NO_STORE });
  } catch (e) {
    console.error("notifications list failed", e);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const a = await getAccess();
  if (!a) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let ids: string[] | "all";
  try {
    const body = (await req.json()) as { ids?: unknown; all?: unknown };
    if (body.all === true) ids = "all";
    else if (Array.isArray(body.ids) && body.ids.length <= 100 && body.ids.every((x) => typeof x === "string" && /^[0-9a-f-]{1,64}$/i.test(x))) ids = body.ids as string[];
    else return NextResponse.json({ error: 'Send {"ids": [...]} or {"all": true}' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  try {
    await collabStore().markRead(a.email, ids);
    return NextResponse.json({ ok: true, unread: await collabStore().unreadCount(a.email) }, { headers: NO_STORE });
  } catch (e) {
    console.error("notifications mark read failed", e);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}
