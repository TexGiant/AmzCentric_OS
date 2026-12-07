import { NextResponse } from "next/server";
import { getAccess } from "@/lib/access";
import { audit } from "@/lib/audit";
import { loadBoard, postMessage } from "@/lib/team/service";
import { teamStore, type TeamMessage } from "@/lib/team/store";

/*
 * The team chat. GET ?after=<ISO time> → messages newer than that (the board polls every few
 * seconds); without it, the latest 100. POST {"body": "..."} → post a message. Board members
 * and admins only; anyone else gets a 404.
 */

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };
const ID = /^[0-9a-z-]{1,64}$/i;

const shape = (m: TeamMessage) => ({ id: m.id, author: m.author, kind: m.kind, body: m.body, meta: m.meta, createdAt: m.createdAt });

async function board(params: Promise<{ id: string }>) {
  const a = await getAccess();
  if (!a) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { id } = await params;
  const b = ID.test(id) ? await loadBoard(a, id) : null;
  if (!b) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { a, b };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const r = await board(params);
  if ("error" in r) return r.error;
  const after = new URL(req.url).searchParams.get("after");
  if (after && Number.isNaN(Date.parse(after))) return NextResponse.json({ error: "after must be a timestamp" }, { status: 400 });
  try {
    const list = await teamStore().messages(r.b.teamId, after ? { after } : { limit: 100 });
    return NextResponse.json({ items: list.map(shape) }, { headers: NO_STORE });
  } catch (e) {
    console.error("team messages list failed", r.b.teamId, e);
    return NextResponse.json({ error: "internal_error" }, { status: 500 });
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const r = await board(params);
  if ("error" in r) return r.error;
  let body: string;
  try {
    const j = (await req.json()) as { body?: unknown };
    body = typeof j.body === "string" ? j.body.trim() : "";
  } catch {
    return NextResponse.json({ error: "Send JSON" }, { status: 400 });
  }
  if (!body) return NextResponse.json({ error: "Write something first." }, { status: 400 });
  if (body.length > 4000) return NextResponse.json({ error: "Keep it under 4,000 characters." }, { status: 400 });
  try {
    const m = await postMessage(r.b, r.a.email, body);
    await audit({ action: "team.message", actor: r.a, target: r.b.teamId, detail: { message: m.id, mentions: m.mentions.length } });
    return NextResponse.json({ item: shape(m) }, { headers: NO_STORE });
  } catch (e) {
    console.error("team message post failed", r.b.teamId, e);
    return NextResponse.json({ error: "Could not send. Try again." }, { status: 500 });
  }
}
