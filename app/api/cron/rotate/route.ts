import { NextResponse } from "next/server";
import { rotateIfDue } from "@/lib/game";
import { pushNow } from "@/lib/vestaboard";
import { cronAuthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

// Vercel Cron ruft das täglich auf; gewechselt wird nur, wenn ROTATE_HOURS (48 h) um sind.
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const q = await rotateIfDue();
  if (q) await pushNow().catch(console.error);
  return NextResponse.json({ rotated: Boolean(q), question: q });
}
