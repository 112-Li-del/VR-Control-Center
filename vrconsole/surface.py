import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


UI_PORT = 8767


def serve_console(html):
    document = html.encode("utf-8")

    class ConsolePage(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/":
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(document)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(document)

        def log_message(self, *args):
            pass

    app = ThreadingHTTPServer(("127.0.0.1", UI_PORT), ConsolePage)
    threading.Thread(target=app.serve_forever, daemon=True).start()
    return app
