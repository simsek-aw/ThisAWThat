import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { store } from "./store";

// AW-Puls = Tageswerte aller Kunden mit Databox-Zahlen, aus dem MCP-Endpunkt des AW Core.
export interface Puls {
  impressions: number;
  clicks: number;
  spend: number;
  revenue: number;
  at: number;
  clients: number;
  skipped: string[];
}

const METRICS = ["impressions", "clicks", "spend", "revenue"] as const;
const AGENT = "vestaboard-puls";

export const awCoreConfigured = () => Boolean(process.env.AW_CORE_MCP_URL && process.env.AW_CORE_TOKEN);
export const getPuls = () => store().get<Puls>("taw:puls");

type ToolResult = { content?: { type: string; text?: string }[]; isError?: boolean };

async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const r = (await client.callTool({ name, arguments: { ...args, agent_name: AGENT } })) as ToolResult;
  const text = r.content?.find((c) => c.type === "text")?.text ?? "";
  if (r.isError) throw new Error(`${name}: ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Holt die heutigen Summen über alle Kunden und speichert sie. */
export async function fetchPuls(): Promise<Puls> {
  if (!awCoreConfigured()) throw new Error("AW_CORE_MCP_URL / AW_CORE_TOKEN fehlen");
  const transport = new StreamableHTTPClientTransport(new URL(process.env.AW_CORE_MCP_URL!), {
    requestInit: { headers: { Authorization: `Bearer ${process.env.AW_CORE_TOKEN}` } },
  });
  const client = new Client({ name: "this-aw-that", version: "1.0.0" });
  await client.connect(transport);
  try {
    const clients = await call<{ key: string; name: string }[]>(client, "list_clients", { scope: "all" });
    const sum: Puls = { impressions: 0, clicks: 0, spend: 0, revenue: 0, at: Date.now(), clients: 0, skipped: [] };

    // in kleinen Gruppen, um den Core nicht zu fluten
    for (let i = 0; i < clients.length; i += 5) {
      await Promise.all(
        clients.slice(i, i + 5).map(async (c) => {
          const m = await call<{ totals?: Record<string, { value: number | null }> }>(client, "get_metrics", {
            client: c.key,
            last_days: 1,
            compare: "none",
            metrics: METRICS,
          }).catch(() => ({}) as { totals?: undefined });
          // Wie im AW-Puls: nur Kunden mit Databox-Zahlen (die liefern „totals“)
          if (!m.totals) return void sum.skipped.push(c.name);
          sum.clients++;
          for (const k of METRICS) sum[k] += Number(m.totals[k]?.value ?? 0);
        }),
      );
    }
    await store().set("taw:puls", sum);
    return sum;
  } finally {
    await client.close().catch(() => {});
  }
}
