import argparse
import base64
import ctypes
import json
import os
import sqlite3
import sys
import threading
from pathlib import Path

import webview
from vrconsole.accounts import Accounts, LoginLocked
from vrconsole.cart import SimulatedCart
from vrconsole.discovery import HeadsetDiscovery
from vrconsole.headset_usb import pair_over_usb
from vrconsole.headsets import Headsets
from vrconsole.hub import Hub, simulate
from vrconsole.media import Media
from vrconsole.network import console_addresses
from vrconsole.pairing import load_pairing_code
from vrconsole.surface import serve_console
from vrconsole.videos import Videos


class Controls:
    def __init__(self, hub, lan, directory):
        self._hub = hub
        self._lan = lan
        self._accounts = Accounts(directory)
        self._videos = Videos(self._accounts.db)
        self._lock = threading.Lock()
        self._media = Media(directory, self._accounts, self._videos, self._lock)
        self._cart = SimulatedCart()
        self._theme_file = Path(directory) / "appearance.txt"
        self.addresses = console_addresses(hub.port, lan)
        self._urls = [entry["url"] for entry in self.addresses]

    def request(self, action, data, token):
        with self._lock:
            try:
                return {"value": self._dispatch(action, data, token)}
            except LoginLocked as error:
                return {"error": str(error), "locked_until": error.locked_until}
            except PermissionError as error:
                return {"error": str(error), "login": True}
            except (ValueError, KeyError, TypeError) as error:
                return {"error": str(error)}
            except sqlite3.Error:
                return {"error": "无法访问本地数据库，请重试"}

    def _dispatch(self, action, data, token):
        auth = self._accounts
        if action == "theme":
            return "light" if self._theme_file.exists() and self._theme_file.read_text() == "light" else "dark"
        if action == "motionPreference":
            path = self._theme_file.with_name("motion.txt")
            return path.read_text() if path.exists() else "full"
        if action == "setupNeeded":
            return auth.empty()
        if action == "register":
            if data.get("role", "guest") != "guest":
                raise ValueError("自行注册仅可创建访客账号，请联系管理员分配其他角色")
            name = data["name"].strip()
            with auth.db:
                auth.db.execute("BEGIN IMMEDIATE")
                if auth.empty():
                    raise ValueError("请先创建初始管理员账号")
                auth.add(name, data["password"], "guest")
                auth.audit(name, "注册访客账号")
            return dict(name=name, role="guest")
        if action == "setup":
            if data.get("role", "admin") != "admin":
                raise ValueError("初始账号必须为管理员")
            with auth.db:
                auth.db.execute("BEGIN IMMEDIATE")
                if not auth.empty():
                    raise ValueError("初始管理员已创建，请登录")
                auth.add(data["name"].strip(), data["password"], "admin")
                auth.audit(data["name"].strip(), "创建初始管理员")
        if action in ("setup", "login"):
            user = auth.login(data["name"], data["password"],
                              "admin" if action == "setup" else data.get("role"))
            self._cart.stop()
            self._cart.sequence = -1
            return user
        role = auth.require(token)
        common = {"status", "logout"}
        operation = {"videos", "previewVideo", "command", "syncPlay"}
        administration = {"themeCreate", "themeDelete", "setTheme", "setMotionPreference", "uploadVideo", "cart",
                          "addHeadset", "pairHeadset", "removeHeadset", "transferFilm",
                          "videoAdd", "videoEdit", "videoDelete", "users", "create",
                          "edit", "delete", "unlock", "reset", "logs", "export"}
        allowed = common | operation
        if role == "admin":
            allowed |= administration
        if action not in allowed:
            raise ValueError("当前角色没有此功能的操作权限")
        if action == "themeCreate":
            with auth.db:
                name = self._videos.create_theme(data.get("name"))
                auth.audit(auth.name, "新增影片主题", name)
            return self._videos.themes()
        if action == "themeDelete":
            with auth.db:
                auth.db.execute("BEGIN IMMEDIATE")
                name = self._videos.delete_theme(data.get("name"))
                auth.audit(auth.name, "删除影片主题", name)
            return self._videos.themes()
        if action == "setMotionPreference" and data.get("level") in ("full", "simple", "off"):
            self._theme_file.with_name("motion.txt").write_text(data["level"])
            return
        if action == "uploadVideo" and role == "admin":
            return self._media.prepare(data, token)
        if action == "previewVideo":
            return self._media.preview_url(data["id"], token)
        if action == "logout":
            self._cart.stop()
            with auth.db:
                auth.audit(auth.name, "退出登录")
            auth.token = auth.name = None
            return
        if action == "setTheme" and data.get("theme") in ("dark", "light"):
            self._theme_file.write_text(data["theme"])
            return
        if action == "cart" and role == "admin":
            state = self._cart.apply(data["action"], data)
            if data["action"] in ("emergency", "connect", "disconnect"):
                with auth.db:
                    auth.audit(auth.name, "模拟小车 " + data["action"], "SIM-CAR")
            return state
        if action == "status":
            return dict(devices=self._hub.snapshot(), videos=self._videos.list(),
                        themes=self._videos.themes(), lan=self._lan,
                        key=self._hub.key if role == "admin" else None,
                        urls=self._urls if role == "admin" else [],
                        transfer=self._hub.transfers.snapshot() if role == "admin" else None,
                        sync=self._hub.sync.snapshot(),
                        cart=self._cart.snapshot())
        if action == "syncPlay":
            film = self._videos.get(data["content_id"])
            self._hub.sync_play(film)
            with auth.db:
                auth.audit(auth.name, "同步切片", film["title"])
            return self._hub.sync.snapshot()
        if action == "transferFilm":
            if not self._lan:
                raise ValueError("请用局域网模式启动中控")
            film = self._videos.get(data["content_id"])
            if not film["media_file"]:
                raise ValueError("这部影片在中控没有可传输的文件")
            source = (self._media.folder / film["media_file"]).resolve()
            if source.parent != self._media.folder.resolve():
                raise ValueError("影片文件位置无效")
            self._hub.transfer_film(film, source, data.get("retry") is True)
            with auth.db:
                auth.audit(auth.name, "传输影片", film["title"])
            return self._hub.transfers.snapshot()
        if action == "addHeadset":
            return self._hub.headsets.add()
        if action == "removeHeadset":
            device_id = data.get("id")
            if not isinstance(device_id, str):
                raise ValueError("请选择要删除的头显")
            return self._hub.remove_headset(device_id)
        if action == "pairHeadset":
            address = data.get("address")
            if not self._lan or address not in self._urls:
                raise ValueError("请选择与头显同一局域网的中控地址")
            device_id = data.get("id")
            if any(device["id"] == device_id and device["online"] for device in self._hub.snapshot()):
                raise ValueError("这台头显已在线")
            pair_over_usb(self._hub.headsets, device_id, address, self._hub.key)
            return device_id
        if action == "command":
            if data.get("action") == "seek":
                target, content, seconds = data.get("target"), data.get("content_id"), data.get("seconds")
                self._hub.seek(target, content, seconds)
                with auth.db:
                    auth.audit(auth.name, "调整播放进度", f"{target} · {content} · {seconds} 秒")
                return 1
            if data.get("action") not in ("play", "pause", "stop", "volume"):
                raise ValueError("未知的头显操作")
            if data["action"] == "volume" and role != "admin":
                raise ValueError("仅管理员可调节头显音量")
            film = self._videos.get(data["content_id"]) if data["action"] == "play" else None
            volume = data.get("volume_percent")
            count = self._hub.send(data["target"], data["action"], film, volume=volume)
            with auth.db:
                detail = " · " + film["id"] if film else f" · {volume}%" if data["action"] == "volume" else ""
                auth.audit(auth.name, "发送 " + data["action"] + detail, data["target"] or "全部设备")
            return count
        if action == "videos":
            return dict(videos=self._videos.list(), themes=self._videos.themes())
        if action in ("videoAdd", "videoEdit", "videoDelete") and role == "admin":
            with auth.db:
                identifier = self._videos.change(action, data)
                auth.audit(auth.name, {"videoAdd":"新增影片","videoEdit":"编辑影片","videoDelete":"删除影片"}[action], identifier)
            if action == "videoDelete":
                self._media.cleanup()
            return self._videos.list()
        if role != "admin":
            raise ValueError("当前账号没有操作权限")
        return auth.manage(action, data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true", help="仅在本机启动两台模拟设备")
    parser.add_argument("--lan", action="store_true", help="兼容旧启动命令：监听局域网")
    parser.add_argument("--no-sim", action="store_true", help="兼容旧启动命令：关闭模拟设备")
    options = parser.parse_args()
    lan_enabled = options.lan or not (options.no_sim or options.demo)
    simulation_enabled = not options.no_sim and (options.demo or options.lan)
    directory = Path(os.environ["LOCALAPPDATA"]) / "VRConsole"
    try:
        pairing_code = load_pairing_code(directory)
        headsets = Headsets(directory / "accounts.sqlite3")
    except (OSError, sqlite3.Error, ValueError) as error:
        ctypes.windll.user32.MessageBoxW(0, f"无法读取或保存头显配置。\n{error}", "长江隧道智慧展厅 VR 综合控制系统", 16)
        return 1
    try:
        hub = Hub("0.0.0.0" if lan_enabled else "127.0.0.1", pairing_code=pairing_code, headsets=headsets)
    except OSError as error:
        ctypes.windll.user32.MessageBoxW(0, f"无法启动头显接口，请检查 8765 端口是否已被占用。\n{error}", "长江隧道智慧展厅 VR 综合控制系统", 16)
        return 1
    if simulation_enabled:
        for name in ("SIM-01", "SIM-02"):
            threading.Thread(target=simulate, args=(hub, name), daemon=True).start()
    web_dir = Path(__file__).resolve().parent / "vrconsole" / "web"
    html = (web_dir / "console.html").read_text(encoding="utf-8")
    for asset in ("console.css", "console.js"):
        html = html.replace("/* " + asset + " */", (web_dir / asset).read_text(encoding="utf-8"))
    photos = []
    for name in ("login", "tunnel", "bridge"):
        encoded = base64.b64encode((web_dir / "assets" / (name + ".jpg")).read_bytes()).decode("ascii")
        photos.append(f'--{name}-photo: url("data:image/jpeg;base64,{encoded}");')
    html = html.replace("</head>", "<style>:root{" + "".join(photos) + "}</style></head>", 1)
    controls = Controls(hub, lan_enabled, directory)
    interfaces = json.dumps(controls.addresses).replace("<", r"\u003c")
    html = html.replace("/* console.addresses */", "const localInterfaces = " + interfaces + ";", 1)
    try:
        try:
            surface = serve_console(html)
        except OSError as error:
            ctypes.windll.user32.MessageBoxW(0, f"无法打开中控界面，请检查本机界面端口是否已被占用。\n{error}", "VR 综合控制系统", 16)
            return 1
        webview.create_window("长江隧道智慧展厅 VR 综合控制系统", url=f"http://127.0.0.1:{surface.server_port}/",
                              js_api=controls, width=1280, height=800, min_size=(650, 510))
        discovery = None
        if lan_enabled:
            try:
                discovery = HeadsetDiscovery(pairing_code, hub.port)
            except OSError as error:
                ctypes.windll.user32.MessageBoxW(0, f"无法启动头显自动发现。请检查 UDP 8766 端口。\n{error}", "头显自动发现", 48)
        try:
            webview.start(gui="edgechromium", private_mode=False, storage_path=str(directory / "webview"))
        finally:
            if discovery is not None:
                discovery.close()
            surface.shutdown()
            surface.server_close()
    finally:
        hub.server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
