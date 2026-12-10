import time


class SimulatedCart:
    """In-memory adapter. No hardware transport is opened."""

    def __init__(self):
        self.connected = True
        self.sequence = -1
        self.stop()

    def stop(self):
        self.direction = "stop"
        self.speed = 0
        self.deadline = 0

    def snapshot(self):
        if time.monotonic() >= self.deadline:
            self.stop()
        return dict(connected=self.connected, direction=self.direction, speed=self.speed)

    def apply(self, action, data):
        seq = data["seq"]
        if type(seq) is not int or seq <= self.sequence:
            return self.snapshot()
        self.sequence = seq
        if action in ("stop", "emergency", "disconnect", "connect"):
            self.stop()
            if action in ("connect", "disconnect"):
                self.connected = action == "connect"
        elif action == "move":
            if not self.connected:
                raise ValueError("模拟连接已断开")
            direction, speed = data["direction"], data["speed"]
            if direction not in ("forward", "back", "left", "right") or type(speed) is not int or not 1 <= speed <= 100:
                raise ValueError("无效的方向或速度")
            self.direction, self.speed = direction, speed
            self.deadline = time.monotonic() + 0.8
        else:
            raise ValueError("未知的小车操作")
        return self.snapshot()
