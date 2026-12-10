# 长江隧道智慧展厅 VR 综合控制系统

这是 Windows 中控的维护仓库。启动入口是 `main.py`，前端位于 `vrconsole/web/`，打包配置是 `VRConsole.spec`。修改后在本仓库提交，推送到 GitHub 的 `main` 分支。

## Windows 上从源码运行

准备 Python 3.12 与 Microsoft Edge WebView2 Runtime。在仓库根目录打开 PowerShell，首次运行时执行：

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe main.py
```

以后更新时，先关闭正在运行的中控，再在同一目录执行：

```powershell
git pull --ff-only
git log -1 --oneline
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe main.py
```

运行后可在「视频播放」页看到「主题片库」「传输影片」「同步切换并播放」及内嵌音量条。首次运行会引导创建本机管理员。主题配色、账号、日志、设备登记、配对码和影片保存在当前 Windows 用户的 `%LOCALAPPDATA%\VRConsole` 中。

## 打包 Windows EXE

在仓库根目录执行：

```powershell
.\.venv\Scripts\python.exe -m PyInstaller --noconfirm VRConsole.spec
```

生成文件为 `dist\VRConsole.exe`。EXE 是打包时的快照，每次更新源码后重新打包。为只使用中控的人提供新 EXE，也可以将它上传到 GitHub Releases。

头显首次 USB 配对需要可用的 `adb.exe`。从源码运行中控或使用发布的 EXE 均可配对已安装头显客户端的 PICO Neo 3。
