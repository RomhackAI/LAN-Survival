#!/usr/bin/env python3
"""Headless-browser test for the website build.

Starts a headless Firefox through geckodriver, opens the exported site and
auto-joins a running host through a join link, then saves screenshots.

    geckodriver --host 127.0.0.1 --port 4444 &
    (cd build/web && python3 -m http.server 8080 --bind 127.0.0.1 &)
    tools/web_test.py "http://127.0.0.1:8080/?join=127.0.0.1&name=BrowserBot&autojoin=1" 60 /tmp/web

Standard library only (urllib + json + base64).
"""
import base64
import json
import sys
import time
import urllib.request

GECKO = "http://127.0.0.1:4444"
url, seconds, out_prefix = sys.argv[1], int(sys.argv[2]), sys.argv[3]


def call(method, path, body=None):
    req = urllib.request.Request(GECKO + path, data=(json.dumps(body).encode() if body is not None else None),
                                 method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.loads(r.read().decode()).get("value")


prefs = {"webgl.force-enabled": "true", "webgl.disabled": "false"}
sess = call("POST", "/session", {"capabilities": {"alwaysMatch": {
    "browserName": "firefox",
    "acceptInsecureCerts": True,   # the LAN website uses a self-signed certificate
    "moz:firefoxOptions": {"args": ["-headless"], "prefs": prefs}}}})
sid = sess["sessionId"]
print("session", sid)
STATE_JS = ("var n=document.getElementById('status-notice'); var c=document.getElementById('canvas');"
            " return 'secure='+isSecureContext+' notice='+(n?JSON.stringify(n.textContent)+' vis='+getComputedStyle(n).visibility:'none')"
            "+' canvas='+(c?c.width+'x'+c.height:'none');")
try:
    call("POST", f"/session/{sid}/window/rect", {"width": 1280, "height": 720})
    call("POST", f"/session/{sid}/timeouts", {"pageLoad": 300000})
    call("POST", f"/session/{sid}/url", {"url": url})
    t = 0
    while t < seconds:
        time.sleep(5)
        t += 5
        try:
            state = call("POST", f"/session/{sid}/execute/sync", {"script": STATE_JS, "args": []})
        except Exception as e:  # noqa: BLE001 - just report it
            state = f"js error: {e}"
        print(f"t={t}s {state}", flush=True)
        if t % 15 == 0 or t >= seconds:
            shot = call("GET", f"/session/{sid}/screenshot")
            path = f"{out_prefix}_{t}.png"
            with open(path, "wb") as f:
                f.write(base64.b64decode(shot))
            print("  screenshot", path, flush=True)
finally:
    call("DELETE", f"/session/{sid}")
