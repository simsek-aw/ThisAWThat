import { NextResponse } from "next/server";
import { isAdmin, unauthorized } from "@/lib/auth";
import { fetchPuls } from "@/lib/awcore";
import { pushNow, showPuls } from "@/lib/vestaboard";

export const maxDuration = 60;

// {action:"show"} = Zahlen holen und zeigen · {action:"restore"} = zurück zum Voting
export async function POST(req: Request) {
  if (!(await isAdmin())) return unauthorized();
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  try {
    if (action === "restore") return NextResponse.json({ board: await pushNow() });
    const puls = await fetchPuls();
    return NextResponse.json({ puls, board: await showPuls(puls) });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 502 });
  }
}
