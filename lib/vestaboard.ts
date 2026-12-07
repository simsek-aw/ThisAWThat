import { after } from "next/server";
import { store } from "./store";
import { getCounts, getCurrent, type Counts, type Current } from "./game";
import type { Puls } from "./awcore";

// Vestaboard Flagship: 6 Zeilen × 22 Spalten, Zeichen-Codes laut Vestaboard-Doku.
const ROWS = 6;
const COLS = 22;
const BAR = 17;
const COLOR_A = 64; // Orange
const COLOR_B = 67; // Blau
// Read/Write-API erlaubt ca. 1 Nachricht / 15 s
const MIN_INTERVAL = 16_000;

const CHARS: Record<string, number> = {
  " ": 0, "!": 37, "@": 38, "#": 39, $: 40, "(": 41, ")": 42, "-": 44, "+": 46, "&": 47, "=": 48,
  ";": 49, ":": 50, "'": 52, '"': 53, "%": 54, ",": 55, ".": 56, "/": 59, "?": 60, "°": 62,
};

function codes(text: string): number[] {
  const t = text
    .toUpperCase()
    .replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE").replace(/ẞ|ß/g, "SS")
    .normalize("NFD").replace(/[̀-ͯ]/g, "");
  return [...t].map((c) => {
    if (c >= "A" && c <= "Z") return c.charCodeAt(0) - 64;
    if (c >= "1" && c <= "9") return 26 + Number(c);
    if (c === "0") return 36;
    return CHARS[c] ?? 0;
  });
}

const blank = () => Array<number>(COLS).fill(0);
function center(text: string) {
  const c = codes(text).slice(0, COLS);
  const row = blank();
  row.splice(Math.floor((COLS - c.length) / 2), c.length, ...c);
  return row;
}
function leftRight(left: string, right: string) {
  const r = codes(right);
  const l = codes(left).slice(0, COLS - r.length - 1);
  const row = blank();
  row.splice(0, l.length, ...l);
  row.splice(COLS - r.length, r.length, ...r);
  return row;
}
function bar(share: number, votes: number, color: number) {
  let n = Math.round(share * BAR);
  if (votes > 0 && n === 0) n = 1;
  const row = blank();
  row.fill(color, 0, n);
  const pct = codes(`${Math.round(share * 100)}%`);
  row.splice(COLS - pct.length, pct.length, ...pct);
  return row;
}

export function layout(q: Pick<Current, "a" | "b" | "prompt">, c: Counts): number[][] {
  const total = c.a + c.b;
  const sa = total ? c.a / total : 0;
  const sb = total ? c.b / total : 0;
  const rows = [
    center(q.prompt || "THIS AW THAT?"),
    leftRight(q.a, String(c.a)),
    bar(sa, c.a, COLOR_A),
    leftRight(q.b, String(c.b)),
    bar(sb, c.b, COLOR_B),
    center(process.env.VESTABOARD_FOOTER || "JETZT VOTEN!"),
  ];
  return rows.slice(0, ROWS);
}

const boardKey = () => (process.env.VESTABOARD_TOKEN || process.env.VESTABOARD_RW_KEY || "").trim();
// ---- AW-Puls ----
const de = (n: number, digits = 0) => n.toLocaleString("de-DE", { maximumFractionDigits: digits });
function big(n: number, unit = "") {
  const u = unit ? ` ${unit}` : "";
  if (n >= 1e6) return `${de(n / 1e6, 1)} MIO${u}`;
  if (n >= 1e5) return `${de(n / 1e3)} TSD${u}`;
  return `${de(Math.round(n))}${u}`;
}

export function pulsLayout(p: Puls): number[][] {
  const time = new Date(p.at).toLocaleTimeString("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
  return [
    center("AW-PULS HEUTE"),
    leftRight("IMPRESSIONEN", p.impressions >= 1e4 && p.impressions < 1e5 ? `${de(p.impressions / 1e3)} TSD` : big(p.impressions)),
    leftRight("KLICKS", big(p.clicks)),
    leftRight("AW-ADSPEND", big(p.spend, "EUR")),
    leftRight("UMSATZ", big(p.revenue, "EUR")),
    center(`STAND ${time}`),
  ];
}

export const boardConfigured = () => Boolean(boardKey());

export interface BoardStatus {
  ok: boolean;
  at: number;
  info: string;
}
export const getBoardStatus = () => store().get<BoardStatus>("taw:vb:status");
/** Die letzten Übertragungen, neueste zuerst. */
export const getBoardLog = async () => (await store().get<BoardStatus[]>("taw:vb:log")) ?? [];

async function post(url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: (await res.text()).slice(0, 300) };
}

// forced: Vestaboards eigenes Limit umgehen – wir drosseln selbst auf 16 s
const FORCED = process.env.VESTABOARD_FORCED !== "0";

async function send(chars: number[][], note = "") {
  const key = boardKey();
  // Aktuelle Cloud API (Token aus web.vestaboard.com → Developer) …
  let r = await post(process.env.VESTABOARD_API_URL || "https://cloud.vestaboard.com/", { "X-Vestaboard-Token": key }, FORCED ? { characters: chars, forced: true } : { characters: chars });
  let api = "Cloud API";
  // … ältere Read/Write-Keys laufen noch über rw.vestaboard.com
  if (r.status === 401 || r.status === 403) {
    const old = await post("https://rw.vestaboard.com/", { "X-Vestaboard-Read-Write-Key": key }, chars);
    if (old.status < 400 || old.status === 409) [r, api] = [old, "Read/Write API"];
    else r = { status: r.status, text: `${r.text} | Read/Write API ${old.status}: ${old.text}` };
  }
  // 409 = gleicher Inhalt wie auf dem Board → kein Fehler
  const ok = r.status < 400 || r.status === 409;
  const status: BoardStatus = {
    ok,
    at: Date.now(),
    info: `${note}${ok ? `${api} ${r.status}` : `Vestaboard ${r.status}`}${r.text && r.text !== "{}" ? ` · ${r.text}` : ""}`,
  };
  await store().set("taw:vb:status", status);
  await store().set("taw:vb:log", [status, ...(await getBoardLog())].slice(0, 10));
  if (!ok) throw new Error(status.info);
}

/** Liest, was Vestaboard selbst als aktuelle Nachricht gespeichert hat. */
export async function readBoard() {
  const key = boardKey();
  let res = await fetch(process.env.VESTABOARD_API_URL || "https://cloud.vestaboard.com/", { headers: { "X-Vestaboard-Token": key }, cache: "no-store" });
  if (res.status === 401 || res.status === 403) {
    res = await fetch("https://rw.vestaboard.com/", { headers: { "X-Vestaboard-Read-Write-Key": key }, cache: "no-store" });
  }
  const text = await res.text();
  let layout: number[][] | null = null;
  let id: string | null = null;
  let created: number | null = null;
  try {
    const j = JSON.parse(text);
    const m = j.currentMessage ?? j;
    layout = typeof m.layout === "string" ? JSON.parse(m.layout) : m.layout ?? null;
    id = m.id ?? null;
    created = m.created ?? m.createdAt ?? null;
  } catch {}
  return { status: res.status, id, created, layout, raw: layout ? undefined : text.slice(0, 500) };
}

const LOCK = "taw:vb:lock";
const DIRTY = "taw:vb:dirty";
const PENDING = "taw:vb:pending";
// Solange gesetzt, zeigt das Board den AW-Puls und Stimmen warten
const MODE = "taw:vb:mode";
export const PULS_MINUTES = Number(process.env.PULS_MINUTES ?? 5);

export const pulsShowing = async () => Boolean(await store().get(MODE));

/** AW-Puls aufs Board; nach PULS_MINUTES schaltet /api/cron/restore zurück aufs Voting (0 = bleibt). */
export async function showPuls(p: Puls) {
  if (!boardConfigured()) return { ok: false, reason: "VESTABOARD_TOKEN fehlt" };
  const s = store();
  await s.set(LOCK, Date.now(), { px: MIN_INTERVAL });
  await s.set(MODE, Date.now(), PULS_MINUTES > 0 ? { px: (PULS_MINUTES + 10) * 60_000 } : undefined);
  await send(pulsLayout(p), "AW-Puls → ");
  return { ok: true };
}

async function sendCurrent() {
  const cur = await getCurrent();
  if (!cur) return { ok: false, reason: "Keine aktive Frage" };
  const c = await getCounts(cur.id);
  await send(layout(cur, c), `${c.a}:${c.b} → `);
  return { ok: true };
}

/** Aktuellen Stand sofort aufs Board schicken (Admin, Fragenwechsel). */
export async function pushNow() {
  if (!boardConfigured()) return { ok: false, reason: "VESTABOARD_TOKEN fehlt" };
  await store().set(LOCK, Date.now(), { px: MIN_INTERVAL });
  await store().del(DIRTY);
  await store().del(MODE);
  return sendCurrent();
}

/**
 * Schickt den Stand, wenn es seit dem letzten Senden neue Stimmen gab und das
 * API-Limit es zulässt. Wird bei jeder Stimme und bei jedem Abruf der Seite aufgerufen
 * (die Seite fragt alle 3 s nach) – so braucht es keine Hintergrund-Timer.
 */
export async function flushBoard() {
  if (!boardConfigured()) return;
  const s = store();
  if (!(await s.get(DIRTY))) return;
  if (await s.get(MODE)) return;
  if (!(await s.set(LOCK, Date.now(), { nx: true, px: MIN_INTERVAL }))) return;
  await s.del(DIRTY);
  try {
    await sendCurrent();
  } catch (e) {
    console.error("Vestaboard:", e);
  }
}

/** Nach jeder Stimme aufrufen. */
export async function scheduleBoardUpdate() {
  if (!boardConfigured()) return;
  const s = store();
  await s.set(DIRTY, Date.now());
  await flushBoard();
  // Falls gerade niemand die Seite offen hat: einmal nach Ablauf des Limits nachsenden
  if (await s.set(PENDING, 1, { nx: true, px: MIN_INTERVAL + 2_000 })) {
    after(async () => {
      await new Promise((r) => setTimeout(r, MIN_INTERVAL + 1_000));
      await flushBoard();
    });
  }
}
