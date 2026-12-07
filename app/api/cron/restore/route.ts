import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { pushNow } from "@/lib/vestaboard";

export const dynamic = "force-dynamic";

// Nach dem AW-Puls wieder das Voting aufs Board
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await pushNow());
  } catch (e) {
    return NextResponse.json({ ok: false, reason: String(e) }, { status: 502 });
  }
}
