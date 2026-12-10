import os
import shutil
import subprocess
from pathlib import Path


PACKAGE = "com.changjiangtunnel.headsetprobe"
ACTIVITY = PACKAGE + "/com.unity3d.player.UnityPlayerActivity"


def _find_adb():
    candidates = [Path(os.environ[name]) / "platform-tools" / "adb.exe"
                  for name in ("ANDROID_SDK_ROOT", "ANDROID_HOME") if os.environ.get(name)]
    if os.environ.get("LOCALAPPDATA"):
        candidates.append(Path(os.environ["LOCALAPPDATA"]) / "Android" / "Sdk" / "platform-tools" / "adb.exe")
    candidates.append(Path(r"E:\Unity\Hub\Editor\2022.3.62f3\Editor\Data\PlaybackEngines\AndroidPlayer\SDK\platform-tools\adb.exe"))
    adb = shutil.which("adb.exe") or next((path for path in candidates if path.is_file()), None)
    if not adb:
        raise ValueError("找不到 ADB。请安装 Android SDK Platform-Tools，并将其加入 PATH")
    return str(adb)


def _run(adb, *args, failure):
    try:
        result = subprocess.run([adb, *args], capture_output=True, text=True, errors="replace",
                                timeout=12, creationflags=subprocess.CREATE_NO_WINDOW)
    except (OSError, subprocess.TimeoutExpired):
        raise ValueError(failure) from None
    if result.returncode:
        raise ValueError(failure)
    return result.stdout.strip()


def pair_over_usb(registry, device_id, address, pairing_code):
    adb = _find_adb()
    connect_help = "请只用 USB 连接一台待配对的头显，并在头显内允许 USB 调试"
    serial = _run(adb, "-d", "get-serialno", failure=connect_help).splitlines()[-1:]
    if not serial or serial[0] in ("unknown", "offline"):
        raise ValueError(connect_help)
    serial = serial[0]
    target = ("-s", serial, "shell")
    package = _run(adb, *target, "pm", "path", PACKAGE, failure="请先在头显安装 Tunnel VR Headset Probe")
    if not package.startswith("package:"):
        raise ValueError("请先在头显安装 Tunnel VR Headset Probe")
    registry.bind_usb(device_id, serial)
    failure = "无法启动头显应用。请唤醒头显后，用同一台设备重试"
    _run(adb, *target, "am", "force-stop", PACKAGE, failure=failure)
    output = _run(adb, *target, "am", "start", "-W", "-n", ACTIVITY,
                  "--es", "serverUrl", address, "--es", "deviceId", device_id,
                  "--es", "pairingKey", pairing_code, failure=failure)
    if "Status: ok" not in output.splitlines():
        raise ValueError(failure)
