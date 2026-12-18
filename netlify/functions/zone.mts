import { getStore } from "@netlify/blobs"
import type { Config } from "@netlify/functions"

// One blob per review ("r/collin_s1e5"), plus "settings". No read-modify-write.
const store = () => getStore({ name: "zone-log", consistency: "strong" })
const KEY = /^[a-z]{2,20}_s[1-5]e\d{1,2}$/  // viewer ids come from the VIEWERS list in index.html
const json = (b: unknown, status = 200) => Response.json(b, { status, headers: { "cache-control": "no-store" } })

export default async (req: Request) => {
  // Optional shared passcode: set ZONE_KEY in Netlify env vars to require it.
  const need = Netlify.env.get("ZONE_KEY")
  if (need && req.headers.get("x-zone-key") !== need) return json({ error: "locked" }, 401)

  const s = store()
  try {
    if (req.method === "GET") {
      const { blobs } = await s.list({ prefix: "r/" })
      const reviews = (await Promise.all(blobs.map(b => s.get(b.key, { type: "json" })))).filter(Boolean)
      const settings = await s.get("settings", { type: "json" })
      return json({ reviews, settings })
    }
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null)
      if (body?.type === "settings") {
        const goal = Math.min(21, Math.max(1, Math.round(Number(body.data?.goal) || 3)))
        const start = /^\d{4}-\d{2}-\d{2}$/.test(body.data?.start) ? body.data.start : null
        if (!start) return json({ error: "bad start date" }, 400)
        await s.setJSON("settings", { goal, start })
        return json({ ok: true })
      }
      const d = body?.data
      if (body?.type !== "review" || !d || !KEY.test(d.key)) return json({ error: "bad review" }, 400)
      const [player, ep] = d.key.split("_")
      const r = Number(d.rating)
      const clean = {
        key: d.key, player, ep,
        rating: r >= 0.25 && r <= 5 ? Math.round(r * 4) / 4 : 0,
        twist: ["called", "blind", "none"].includes(d.twist) ? d.twist : "",
        comment: String(d.comment ?? "").slice(0, 4000),
        watchedAt: /^\d{4}-\d{2}-\d{2}$/.test(d.watchedAt) ? d.watchedAt : new Date().toISOString().slice(0, 10),
        updatedAt: Date.now(),
      }
      await s.setJSON("r/" + d.key, clean)
      return json({ ok: true, review: clean })
    }
    if (req.method === "DELETE") {
      const key = new URL(req.url).searchParams.get("key") || ""
      if (!KEY.test(key)) return json({ error: "bad key" }, 400)
      await s.delete("r/" + key)
      return json({ ok: true })
    }
    return json({ error: "method not allowed" }, 405)
  } catch (e) {
    console.error(e)
    return json({ error: "storage error" }, 500)
  }
}

export const config: Config = { path: "/api/zone" }
