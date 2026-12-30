"""The Echo Dot's settings page, from the client's side (echo-dot-assist, web.c): requests signed with a
key the Dot approves when its action button is pressed, once.

X25519 is written out (RFC 7748) because the box's Python has no `cryptography`. It runs only to agree on
the key, at a start.
"""
import hashlib
import http.client
import json
import os
import time
from urllib.parse import urlsplit

P = 2**255 - 19


def x25519(scalar, point):
    k = bytearray(scalar)
    k[0] &= 248
    k[31] = k[31] & 127 | 64
    k = int.from_bytes(k, "little")
    x1 = int.from_bytes(point, "little") % 2**255
    x2, z2, x3, z3, swap = 1, 0, x1, 1, 0
    for t in reversed(range(255)):
        bit = k >> t & 1
        if swap ^ bit:
            x2, x3, z2, z3 = x3, x2, z3, z2
        swap = bit
        a, b, c, d = x2 + z2, x2 - z2, x3 + z3, x3 - z3
        aa, bb, da, cb = a * a % P, b * b % P, d * a % P, c * b % P
        e = aa - bb
        x3, z3 = (da + cb) ** 2 % P, x1 * (da - cb) ** 2 % P
        x2, z2 = aa * bb % P, e * (aa + 121665 * e) % P
    if swap:
        x2, z2 = x3, z3
    return (x2 * pow(z2, P - 2, P) % P).to_bytes(32, "little")


class NotApproved(Exception):
    """The Dot does not know this key: its button has to be pressed."""


class Dot:
    def __init__(self, url, key_file):
        parts = urlsplit(url)
        self.address = (parts.hostname, parts.port or 80)
        if not key_file.exists():
            key_file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with open(os.open(key_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                f.write(os.urandom(32))
        secret = key_file.read_bytes()
        self.pub = x25519(secret, (9).to_bytes(32, "little"))
        device = bytes.fromhex(json.loads(self._send("GET", "/api/hello")[1])["pub"])
        self.key = hashlib.blake2b(b"hassmic web 1" + device + self.pub, key=x25519(secret, device),
                                   digest_size=32).digest()
        self.counter = 0

    def _send(self, method, path, body=b"", headers=None):
        link = http.client.HTTPConnection(*self.address, timeout=20)
        try:
            link.request(method, path, body=body, headers=headers or {})
            answer = link.getresponse()
            return answer.status, answer.read(), answer.headers
        finally:
            link.close()

    def _mac(self, text):
        return hashlib.blake2b(text, key=self.key, digest_size=16).hexdigest()

    def call(self, method, path, body=""):
        body = body.encode()
        self.counter = max(self.counter + 1, int(time.time() * 1e6))
        status, data, headers = self._send(method, path, body, {
            "X-HM-Pub": self.pub.hex(), "X-HM-Ctr": str(self.counter),
            "X-HM-Mac": self._mac(f"{method}\n{path}\n{self.counter}\n".encode() + body)})
        if status == 401:
            raise NotApproved("the Dot has not approved the mini PC yet")
        if headers.get("X-HM-Mac") != self._mac(f"RESP\n{self.counter}\n".encode() + data):
            raise ValueError("the answer is not signed by the Dot")
        if status != 200:
            try:
                why = json.loads(data).get("error")
            except ValueError:
                why = None
            raise ValueError(why or f"HTTP {status}")
        return data.decode()

    def json(self, method, path, body=""):
        return json.loads(self.call(method, path, body))

    def ask(self, label):
        """{"login": "approved" | "waiting" | "refused", "why"}: while waiting, the ring asks for the button."""
        return json.loads(self._send("POST", "/api/login", f"{self.pub.hex()} {label}".encode())[1])
