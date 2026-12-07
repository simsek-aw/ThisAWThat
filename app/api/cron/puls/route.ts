import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { fetchPuls } from "@/lib/awcore";
import { showPuls } from "@/lib/vestaboard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Stündlich (GitHub Actions): AW-Puls aus dem AW Core holen und aufs Board
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const puls = await fetchPuls();
    return NextResponse.json({ puls, board: await showPuls(puls) });
  } catch (e) {
    console.error("AW-Puls:", e);
    return NextResponse.json({ error: String(e) }, { status: 502 });
  }
}
