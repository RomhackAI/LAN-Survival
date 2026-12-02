// LAN Survival - public lobby registry (runs inside a Durable Object so every
// Worker isolate sees the same list). Hosts POST their game every 15 s; entries
// expire 60 s after the last heartbeat. Only public games are listed - private
// games never talk to this service.
//
//   POST   /api/lobbies            upsert (register / heartbeat)
//   GET    /api/lobbies?subnet=x   list: internet games + LAN games on subnet "x"
//   DELETE /api/lobbies/<id>       remove (needs the lobby's secret token)
//
// POST body: { id, token, name, address, web_address?, scope, subnet?, players, max_players, day, version }

import { DurableObject } from "cloudflare:workers";

const MAX_LOBBIES = 200;
const MAX_POSTS_PER_MINUTE = 20;
const KEEP_ALIVE_MS = 60_000;

export class LobbyRegistry extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.lobbies = new Map(); // id -> entry
    this.posts = new Map(); // ip -> timestamps
  }

  prune() {
    const now = Date.now();
    for (const [id, l] of this.lobbies) if (l.expires < now) this.lobbies.delete(id);
  }

  /** Called through the Durable Object stub with plain data (not a Request). */
  async handleApi(req) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    };
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });

    this.prune();
    const method = req.method;

    if (method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    if (method === "GET") {
      const subnet = (req.query.subnet || "").toString().slice(0, 15);
      const includeLan = req.query.include_lan === "1";
      const version = parseInt(req.query.version || "0", 10) || 0;
      const list = [];
      for (const l of this.lobbies.values()) {
        if (version && l.version !== version) continue;
        if (l.scope === "internet" || (subnet && l.subnet === subnet) || includeLan) {
          list.push({
            id: l.id, name: l.name, address: l.address, web_address: l.web_address || "",
            scope: l.scope, players: l.players, max_players: l.max_players, day: l.day,
          });
        }
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      return json({ ok: true, lobbies: list });
    }

    if (method === "POST") {
      // crude rate limit per IP keeps someone from flooding the list
      const now = Date.now();
      const stamps = (this.posts.get(req.ip) || []).filter((t) => now - t < 60_000);
      if (stamps.length >= MAX_POSTS_PER_MINUTE) return json({ ok: false, error: "Too many requests" }, 429);
      stamps.push(now);
      this.posts.set(req.ip, stamps);

      let body;
      try {
        body = JSON.parse(req.body || "{}");
      } catch {
        return json({ ok: false, error: "Invalid JSON" }, 400);
      }
      const id = String(body.id || "").slice(0, 32);
      const token = String(body.token || "").slice(0, 64);
      const address = String(body.address || "").slice(0, 120);
      const name = String(body.name || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 32);
      const scope = body.scope === "lan" ? "lan" : "internet";
      if (!/^[a-z0-9]{6,32}$/.test(id) || token.length < 8 || !/^wss?:\/\/[^\s]+$/.test(address) || !name) {
        return json({ ok: false, error: "Bad lobby data" }, 400);
      }
      if (!this.lobbies.has(id) && this.lobbies.size >= MAX_LOBBIES) {
        return json({ ok: false, error: "Registry is full" }, 503);
      }
      const ttl = Math.min(KEEP_ALIVE_MS, Math.max(10_000, (parseInt(body.ttl_seconds, 10) || 60) * 1000));
      this.lobbies.set(id, {
        id, token, address, name, scope,
        web_address: String(body.web_address || "").slice(0, 120),
        subnet: String(body.subnet || "").slice(0, 15),
        players: Math.max(0, parseInt(body.players, 10) || 0),
        max_players: Math.max(1, parseInt(body.max_players, 10) || 8),
        day: Math.max(1, parseInt(body.day, 10) || 1),
        version: parseInt(body.version, 10) || 0,
        expires: now + ttl,
      });
      return json({ ok: true, id });
    }

    if (method === "DELETE") {
      const id = (req.path.split("/").pop() || "").slice(0, 32);
      let body = {};
      try {
        body = JSON.parse(req.body || "{}");
      } catch {}
      const token = String(req.query.token || body.token || "");
      const l = this.lobbies.get(id);
      if (l && l.token === token) this.lobbies.delete(id);
      return json({ ok: true });
    }

    return json({ ok: false, error: "Method not allowed" }, 405);
  }
}
