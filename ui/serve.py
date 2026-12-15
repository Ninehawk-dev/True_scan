#!/usr/bin/env python3
"""Static server for the TrueScan UI trial, with an /api proxy to the engine.

    python3 ui/serve.py                     # http://localhost:8002
    python3 ui/serve.py --engine http://127.0.0.1:8000
    python3 ui/serve.py --cert c.pem --key k.pem     # https, needed for phone testing

The proxy exists so the UI can call the FastAPI engine same-origin. That avoids
adding CORS middleware to app.py — no engine code is touched.
"""
import argparse, http.server, os, socketserver, ssl, urllib.error, urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
ENGINE = "http://127.0.0.1:8000"
HOP = {"host", "connection", "content-length", "transfer-encoding", "accept-encoding"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def log_message(self, fmt, *args):
        print("  %s" % (fmt % args))

    # ── proxy ──────────────────────────────────────────
    def _proxy(self):
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else None
        req = urllib.request.Request(ENGINE + self.path, data=body, method=self.command)
        for k, v in self.headers.items():
            if k.lower() not in HOP:
                req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=180) as r:
                data = r.read()
                self.send_response(r.status)
                for k, v in r.headers.items():
                    if k.lower() not in HOP:
                        self.send_header(k, v)
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
        except urllib.error.HTTPError as e:
            data = e.read()
            self.send_response(e.code)
            self.send_header("content-type", e.headers.get("content-type", "application/json"))
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception as exc:
            msg = ('{"detail":{"error":"engine unreachable at %s — %s"}}' % (ENGINE, exc)).encode()
            self.send_response(502)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def _static_or_proxy(self, verb):
        if self.path.startswith("/api"):
            return self._proxy()
        if verb == "GET":
            return super().do_GET()
        if verb == "HEAD":
            return super().do_HEAD()
        self.send_error(405)

    def do_GET(self):    self._static_or_proxy("GET")
    def do_HEAD(self):   self._static_or_proxy("HEAD")
    def do_POST(self):   self._proxy()
    def do_DELETE(self): self._proxy()
    def do_PATCH(self):  self._proxy()
    def do_PUT(self):    self._proxy()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8002)
    p.add_argument("--engine", default=ENGINE)
    p.add_argument("--cert"); p.add_argument("--key")
    a = p.parse_args()
    ENGINE = a.engine.rstrip("/")

    srv = Server(("0.0.0.0", a.port), Handler)
    scheme = "http"
    if a.cert and a.key:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(a.cert, a.key)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
        scheme = "https"

    print(f"\n  TrueScan UI   {scheme}://localhost:{a.port}")
    print(f"  /api        → {ENGINE}")
    print("  Ctrl-C to stop\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n  stopped")
