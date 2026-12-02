// WebSurvival - static game site + lobby registry on Cloudflare Workers.
//
// * The game is pure static files (index.html, js/, css/) served from ./public.
// * /api/lobbies: the public server browser (see lobby.js, a Durable Object).
//   (Reserved for the multiplayer phase - the game is single-player today.)
import { LobbyRegistry } from "./lobby.js";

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

    return env.ASSETS.fetch(request);
  },
};

export { LobbyRegistry };
