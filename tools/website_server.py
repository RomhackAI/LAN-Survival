#!/usr/bin/env python3
"""LAN Survival website server (standard library only).

Serves the browser build (build/web) and proxies the game's WebSocket on the
same port, so friends only need ONE link:

    https://192.168.0.47:8443/?join=192.168.0.47

Why HTTPS: browsers only let Godot start in a "secure context". http://localhost
counts as secure, but http://<LAN IP> does not - and an https page may only open
wss:// connections. So we serve TLS ourselves (self-signed certificate, one
"Advanced -> proceed" click per browser) and relay the WebSocket to the plain
game server on 127.0.0.1:7777.

    python3 tools/website_server.py                 # https://<LAN IP>:8443
    python3 tools/website_server.py --port 9000
    python3 tools/website_server.py --no-tls --bind 127.0.0.1   # behind a tunnel / localhost tests
"""
import argparse
import functools
import http.server
import ipaddress
import os
import selectors
import socket
import ssl
import subprocess
import sys

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))


def lan_ip() -> str:
    """Best guess of this machine's private LAN address."""
    ips = []
    try:
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout
        ips = [a for a in out.split() if ":" not in a]
    except Exception:  # noqa: BLE001
        pass
    if not ips:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("10.255.255.255", 1))
            ips = [s.getsockname()[0]]
        finally:
            s.close()
    private = []
    for a in ips:
        try:
            if ipaddress.ip_address(a).is_private and not a.startswith("127."):
                private.append(a)
        except ValueError:
            pass
    for want in ("192.168.", "10.", "172."):
        for a in private:
            if a.startswith(want):
                return a
    return private[0] if private else (ips[0] if ips else "127.0.0.1")


def ensure_cert(cert_dir: str, extra_ip: str):
    """Create (or renew when the LAN IP changes) a self-signed certificate."""
    cert = os.path.join(cert_dir, "cert.pem")
    key = os.path.join(cert_dir, "key.pem")
    san_file = os.path.join(cert_dir, "san.txt")
    san = "DNS:localhost,IP:127.0.0.1"
    if extra_ip and extra_ip != "127.0.0.1":
        san += ",IP:" + extra_ip
    if os.path.exists(cert) and os.path.exists(key):
        try:
            if open(san_file).read().strip() == san:
                return cert, key
        except OSError:
            pass
    os.makedirs(cert_dir, exist_ok=True)
    cmd = ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650",
           "-keyout", key, "-out", cert, "-subj", "/CN=LAN Survival",
           "-addext", "subjectAltName=" + san]
    subprocess.run(cmd, check=True, capture_output=True)
    with open(san_file, "w") as f:
        f.write(san + "\n")
    return cert, key


def proxy_websocket(handler, game_host: str, game_port: int) -> None:
    """Relay a WebSocket upgrade to the game server and splice the sockets."""
    try:
        upstream = socket.create_connection((game_host, game_port), timeout=5)
    except OSError:
        handler.send_error(502, "Game server is not running (start a host first)")
        return
    upstream.settimeout(None)
    # Forward the original handshake request (path and headers untouched).
    lines = [handler.requestline] + [f"{k}: {v}" for k, v in handler.headers.items()]
    upstream.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1"))
    downstream = handler.connection
    downstream.settimeout(None)
    sel = selectors.DefaultSelector()
    sel.register(upstream, selectors.EVENT_READ, "up")
    sel.register(downstream, selectors.EVENT_READ, "down")
    print(f"  [ws] browser connected ({handler.client_address[0]}) -> game server", flush=True)
    try:
        while True:
            for key, _ in sel.select():
                if key.data == "up":
                    data = upstream.recv(65536)
                    if not data:
                        break
                    downstream.sendall(data)
                else:
                    data = handler.rfile.read1(65536)
                    if not data:
                        break
                    upstream.sendall(data)
            else:
                continue
            break
    except (OSError, ssl.SSLError, ValueError) as e:
        print(f"  [ws] relay ended: {type(e).__name__}: {e}", flush=True)
    else:
        print("  [ws] relay ended: connection closed by peer", flush=True)
    finally:
        sel.close()
        upstream.close()
        handler.close_connection = True
        print("  [ws] browser disconnected", flush=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    game_host = "127.0.0.1"
    game_port = 7777
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=kwargs.pop("directory", None), **kwargs)

    def do_GET(self):
        if "websocket" in self.headers.get("Upgrade", "").lower():
            proxy_websocket(self, self.game_host, self.game_port)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the console readable
        if args and str(args[0]).startswith(("GET", "HEAD")):
            return
        sys.stderr.write("  " + fmt % args + "\n")


def main() -> None:
    ap = argparse.ArgumentParser(description="Serve the LAN Survival browser build + relay the game WebSocket.")
    ap.add_argument("--web-dir", default=os.path.join(ROOT, "build", "web"))
    ap.add_argument("--port", type=int, default=8443)
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--game-host", default="127.0.0.1")
    ap.add_argument("--game-port", type=int, default=7777)
    ap.add_argument("--cert-dir", default=os.path.join(ROOT, "build", "certs"))
    ap.add_argument("--no-tls", action="store_true", help="plain http (behind a tunnel, or localhost tests)")
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--link-suffix", default="", help="appended to the printed links (e.g. '&code=ABC12')")
    args = ap.parse_args()

    if not os.path.exists(os.path.join(args.web_dir, "index.html")):
        sys.exit(f"No website build in {args.web_dir} - run tools/export_builds.sh first.")
    Handler.game_host = args.game_host
    Handler.game_port = args.game_port
    tls = not args.no_tls
    httpd = http.server.ThreadingHTTPServer((args.bind, args.port),
                                            functools.partial(Handler, directory=args.web_dir))
    scheme = "http"
    if tls:
        if not subprocess.run(["which", "openssl"], capture_output=True).returncode == 0:
            print("openssl not found - serving plain HTTP (browsers will refuse http://<LAN IP>).")
            tls = False
        else:
            ip = lan_ip()
            cert, key = ensure_cert(args.cert_dir, ip)
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            ctx.load_cert_chain(cert, key)
            httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
            scheme = "https"
    ip = lan_ip()
    host_part = ip if args.bind == "0.0.0.0" else args.bind
    if not args.quiet:
        print("=" * 78)
        print(f"  LAN Survival website  ->  {scheme}://{host_part}:{args.port}/?join={host_part}{args.link_suffix}")
        print(f"  On this PC            ->  {scheme}://localhost:{args.port}/?join=localhost{args.link_suffix}")
        print(f"  Game server relayed   ->  {args.game_host}:{args.game_port} (WebSocket)")
        if tls:
            print("  First visit: the browser warns about the self-signed certificate.")
            print('  Click "Advanced" -> "Proceed" (Chrome/Edge) or "Accept the Risk" (Firefox).')
        print("  Ctrl+C stops the server.  Press Ctrl+C in the game-night script to stop both.")
        print("=" * 78, flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
