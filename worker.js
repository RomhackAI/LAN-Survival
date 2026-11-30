// LAN Survival - website + lobby registry on Cloudflare Workers.
//
// * Static assets from ./public (tools/publish_website.sh regenerates it).
//   The Godot engine file (index.wasm, ~44 MB) is stored gzipped (~9 MB) because
//   Cloudflare limits static assets to 25 MB per file - and it loads 4x faster.
//   Browsers decompress "Content-Encoding: gzip" transparently, so the game's
//   loader still simply fetches /index.wasm.
// * /api/lobbies: the public server browser (see lobby.js, a Durable Object).
import { LobbyRegistry } from "./lobby.js";

const PRECOMPRESSED = {
  "/index.wasm": "application/wasm",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/lobbies" || url.pathname.startsWith("/api/lobbies/")) {
      const stub = env.LOBBY.get(env.LOBBY.idFromName("global"));
      const body = request.method === "GET" || request.method === "OPTIONS" ? "" : await request.text();
      return stub.handleApi({
        method: request.method,
        path: url.pathname,
        query: Object.fromEntries(url.searchParams),
        body,
        ip: request.headers.get("CF-Connecting-IP") || "?",
      });
    }

    const type = PRECOMPRESSED[url.pathname];
    if (type) {
      const gz = new URL(url);
      gz.pathname = url.pathname + ".gz";
      const res = await env.ASSETS.fetch(new Request(gz, request));
      if (res.ok) {
        const headers = new Headers(res.headers);
        headers.set("Content-Encoding", "gzip");
        headers.set("Content-Type", type);
        headers.set("Cache-Control", "public, max-age=3600");
        // encodeBody: "manual" = the body is already gzip-encoded; without it the Workers
        // runtime would compress it a second time.
        return new Response(res.body, { status: 200, headers, encodeBody: "manual" });
      }
    }
    return env.ASSETS.fetch(request);
  },
};

export { LobbyRegistry };
