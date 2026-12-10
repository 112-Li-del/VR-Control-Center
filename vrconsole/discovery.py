import hmac
import re
import socket
import threading


class HeadsetDiscovery:
    def __init__(self, pairing_code, websocket_port, port=8766):
        self._key = pairing_code.encode("utf-8")
        self._websocket_port = websocket_port
        self._stopped = threading.Event()
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as listener:
            listener.bind(("0.0.0.0", port))
            listener.settimeout(0.5)
            self._socket = listener.dup()
        self.port = self._socket.getsockname()[1]
        self._thread = threading.Thread(target=self._listen, daemon=True)
        self._thread.start()

    def close(self):
        self._stopped.set()
        self._thread.join()
        self._socket.close()

    def _listen(self):
        while not self._stopped.is_set():
            try:
                request, peer = self._socket.recvfrom(256)
                match = re.fullmatch(rb"(VRC1\|find\|[a-f0-9]{32})\|([a-f0-9]{64})", request)
                if match is None or not hmac.compare_digest(self._sign(match[1]), match[2]):
                    continue

                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
                    route.connect(peer)
                    host = route.getsockname()[0]
                nonce = match[1].split(b"|")[-1].decode("ascii")
                body = f"VRC1|here|{nonce}|{host}|{self._websocket_port}".encode("ascii")
                self._socket.sendto(body + b"|" + self._sign(body), peer)
            except OSError:
                continue

    def _sign(self, body):
        return hmac.digest(self._key, body, "sha256").hex().encode("ascii")
