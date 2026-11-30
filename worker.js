// LAN Survival - website on Cloudflare Workers (static assets + this small Worker).
//
// The Godot engine file (index.wasm, ~44 MB) is stored gzipped (~11 MB) because
// Cloudflare limits static assets to 25 MB per file - and it loads 4x faster.
// Browsers decompress "Content-Encoding: gzip" transparently, so the game's
// loader still simply fetches /index.wasm. Everything else is served as-is.
const PRECOMPRESSED = {
  "/index.wasm": "application/wasm",
};

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const type = PRECOMPRESSED[path];
    if (type) {
      const gz = new URL(request.url);
      gz.pathname = path + ".gz";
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
