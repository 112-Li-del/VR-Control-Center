import json
import re
import secrets
import sqlite3
import threading
import time
import uuid

from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect
from websockets.sync.server import serve

from .film_transfer import FilmTransfers
from .sync_playback import SyncPlayback


STATES = ("idle", "playing", "paused")
COMMANDS = ("play", "pause", "stop", "volume")


class Hub:
    def __init__(self, host="127.0.0.1", port=8765, *, pairing_code=None, headsets=None):
        self.key = secrets.token_urlsafe(12) if pairing_code is None else pairing_code
        self.lock = threading.RLock()
        self.devices = {}
        self.connections = {}
        self.headsets = headsets
        self.transfers = FilmTransfers()
        self.sync = SyncPlayback()
        self.server = serve(self.session, host, port, max_size=4096,
                            compression=None, ping_interval=10, ping_timeout=10)
        self.port = self.server.socket.getsockname()[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def session(self, ws):
        device = None
        try:
            hello = json.loads(ws.recv(timeout=5))
            if (ws.request.path != "/headset/v1" or hello.get("type") != "hello"
                    or hello.get("key") != self.key):
                ws.close(1008, "registration rejected")
                return
            name = hello["id"]
            kind = hello["kind"]
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", name) or kind not in ("sim", "headset"):
                raise ValueError("invalid registration")
            acknowledge = hello.get("state_ack") is True
            with self.lock:
                if kind == "headset" and self.headsets is not None:
                    name = self.headsets.seen(name)
                    if name is None:
                        ws.close(1008, "device removed")
                        return
                if name in self.connections:
                    ws.close(1008, "duplicate device")
                    return
                device = name
                self.connections[name] = ws
                self.devices[name] = dict(id=name, kind=kind, online=True, state="waiting",
                                          seconds=0, content_id=None, duration=None, lastReport=time.monotonic(),
                                          film_transfer=kind == "headset" and hello.get("film_transfer") is True,
                                          sync_play=kind == "headset" and hello.get("sync_play") is True)
                ws.send('{"type":"welcome","state_ack":true}' if acknowledge else '{"type":"welcome"}')
            for raw in ws:
                report = json.loads(raw)
                if report.get("type") in ("sync_checked", "sync_ready", "sync_started", "sync_failed"):
                    self.sync.report(name, ws, report)
                    continue
                if report.get("type") in ("film_next", "film_result"):
                    reply = self.transfers.report(name, ws, report)
                    if reply is not None:
                        ws.send(reply)
                    continue
                seconds = report["seconds"]
                if (report.get("type") != "state" or report["state"] not in STATES
                        or type(seconds) is not int or not 0 <= seconds <= 2147483647):
                    raise ValueError("invalid report")
                content = report.get("content_id", report.get("contentId"))
                duration = report.get("duration")
                volume = report.get("volume_percent")
                if type(volume) is not int or not 0 <= volume <= 100:
                    volume = None
                if content is not None and (not isinstance(content, str) or len(content) > 80):
                    raise ValueError("invalid content id")
                if duration is not None and (type(duration) is not int or not 1 <= duration <= 2147483647):
                    raise ValueError("invalid duration")
                with self.lock:
                    if self.connections.get(device) is not ws:
                        break
                    self.devices[name].update(state=report["state"], seconds=seconds,
                                              content_id=content, duration=duration,
                                              can_seek=kind == "headset" and report.get("can_seek") is True,
                                              lastReport=time.monotonic())
                    if volume is not None:
                        self.devices[name]["volume_percent"] = volume
                    else:
                        self.devices[name].pop("volume_percent", None)
                if acknowledge:
                    ws.send('{"type":"state_ack"}')
        except (TimeoutError, ConnectionClosed):
            pass
        except (ValueError, TypeError, KeyError, AttributeError):
            ws.close(1008, "invalid message")
        except sqlite3.Error:
            ws.close(1011, "headset registry unavailable")
        finally:
            if device:
                with self.lock:
                    if self.connections.get(device) is ws:
                        del self.connections[device]
                        self.devices[device]["online"] = False
                self.transfers.disconnected(ws)
                self.sync.disconnected(device, ws)

    def remove_headset(self, device_id):
        with self.lock:
            name = self.headsets.remove(device_id)
            connection = self.connections.pop(name, None)
            self.devices.pop(name, None)
        if connection is not None:
            self.transfers.disconnected(connection)
            self.sync.disconnected(name, connection)
            connection.close(1008, "device removed")
        return name

    def snapshot(self):
        with self.lock:
            devices = {name: dict(report, stale=time.monotonic()-report["lastReport"] > 5)
                       for name, report in self.devices.items()}
            if self.headsets is not None:
                for name, paired in self.headsets.all():
                    devices.setdefault(name, dict(id=name, kind="headset", online=False, stale=False,
                                                  state="waiting", seconds=0, content_id=None, duration=None))
                    devices[name]["pending"] = not bool(paired)
            return sorted(devices.values(), key=lambda device: device["id"])

    def transfer_film(self, film, source, retry=False):
        with self.lock:
            devices = [(d["id"], d["online"] and not d["stale"], d.get("film_transfer", False),
                        self.connections.get(d["id"])) for d in self.snapshot() if d["kind"] == "headset"]
            self.transfers.start(film, source, devices, retry)

    def sync_play(self, film):
        with self.lock:
            ready = [device for device in self.snapshot() if device["kind"] == "headset"
                     and device["online"] and not device["stale"]]
            if not ready:
                raise ValueError("当前没有在线头显")
            older = [device["id"] for device in ready if not device.get("sync_play")]
            if older:
                raise ValueError("以下头显需升级到 1.5 才能同步切片：" + "、".join(older))
            self.sync.start(film, {device["id"]: self.connections[device["id"]] for device in ready})

    def seek(self, target, content_id, seconds):
        if not isinstance(target, str) or not isinstance(content_id, str) or type(seconds) is not int:
            raise ValueError("请选择头显、影片和有效的播放位置")
        with self.lock:
            device = self.devices.get(target)
            socket = self.connections.get(target)
            sync = self.sync.snapshot()
            if sync and sync["active"]:
                raise ValueError("请等待同步切片完成")
            if not socket or not device or time.monotonic() - device["lastReport"] > 5:
                raise ValueError("头显已离线或状态超时")
            if device["content_id"] != content_id or device["state"] not in ("playing", "paused"):
                raise ValueError("头显正在切换影片，请重新选择播放位置")
            if not device.get("can_seek") or not 0 <= seconds < (device["duration"] or 0):
                raise ValueError("当前影片或头显不支持此播放位置")
            try:
                socket.send(json.dumps(dict(type="command", action="seek", commandId=uuid.uuid4().hex,
                                            content_id=content_id, seconds=seconds)))
            except ConnectionClosed:
                raise ValueError("头显已断开连接") from None

    def send(self, target, action, film=None, *, volume=None):
        if action not in COMMANDS:
            raise ValueError("unknown command")
        if action == "volume" and (type(volume) is not int or not 0 <= volume <= 100):
            raise ValueError("音量须为 0–100 的整数")
        if action in ("play", "pause", "stop"):
            self.sync.cancel("已执行其他播放操作")
        with self.lock:
            recipients = [(name, ws) for name, ws in self.connections.items()
                          if target is None or target == name]
            if action == "volume":
                recipients = [(name, ws) for name, ws in recipients
                              if "volume_percent" in self.devices[name]
                              and time.monotonic() - self.devices[name]["lastReport"] <= 5]
        payload = dict(type="command", commandId=uuid.uuid4().hex, action=action)
        if action == "play":
            payload.update(content_id=film["id"], contentId=film["id"], duration=film["duration"], restart=target is None)
        elif action == "volume":
            payload["volume_percent"] = volume
        sent = 0
        for name, ws in recipients:
            try:
                ws.send(json.dumps(payload))
                sent += 1
            except ConnectionClosed:
                pass
        return sent


def simulate(hub, name):
    url = f"ws://127.0.0.1:{hub.port}/headset/v1"
    with connect(url, proxy=None) as ws:
        ws.send(json.dumps(dict(type="hello", id=name, kind="sim", key=hub.key)))
        ws.recv()
        state, elapsed = "idle", 0.0
        content, duration = None, None
        tick = time.monotonic()
        while True:
            ws.send(json.dumps(dict(type="state", state=state, seconds=int(elapsed), content_id=content, duration=duration)))
            try:
                command = json.loads(ws.recv(timeout=1))
            except TimeoutError:
                command = None
            now = time.monotonic()
            if state == "playing":
                elapsed += now - tick
                if elapsed >= duration:
                    state, elapsed, content, duration = "idle", 0.0, None, None
            tick = now
            if command:
                if command["action"] == "play":
                    if content != command["content_id"] or command["restart"]:
                        elapsed = 0.0
                    content, duration = command["content_id"], command["duration"]
                    state = "playing"
                elif command["action"] == "pause" and state == "playing":
                    state = "paused"
                elif command["action"] == "stop":
                    state, elapsed, content, duration = "idle", 0.0, None, None
