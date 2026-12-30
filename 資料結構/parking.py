"""以 List、Dictionary 與 deque 管理智慧停車場。"""
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from math import ceil

#停放紀錄
@dataclass(frozen=True)
class ParkingRecord:
    plate: str
    space: int
    entry_time: datetime

#離場結果
@dataclass(frozen=True)
class ExitResult:
    plate: str
    space: int
    duration_seconds: float
    billed_hours: int
    fee: int
    admitted_plate: str | None

#停車場管理系統
class ParkingLot:
    HOURLY_RATE = 30

    def __init__(self, capacity=10, clock=None):
        if isinstance(capacity, bool) or not isinstance(capacity, int) or capacity <= 0:
            raise ValueError("車位數量必須是正整數。")
        # List 儲存所有車位；None 為空位，索引加一為車位編號。
        self.spaces: list[str | None] = [None] * capacity
        # Dictionary 以車牌為鍵，快速查找車位與入場時間。
        self.vehicles: dict[str, ParkingRecord] = {}
        # deque 尾端入列、前端出列，實現 FIFO 先進先出。
        self.waiting: deque[str] = deque()
        self._clock = clock or datetime.now
#整理與驗證車牌
    @staticmethod
    def normalize_plate(plate):
        if not isinstance(plate, str):
            raise ValueError("車牌必須是文字。")
        plate = plate.strip().upper()
        if (not plate or len(plate) > 10
                or not all(c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-" for c in plate)
                or not any(c.isalnum() for c in plate)):
            raise ValueError("車牌須為 1 至 10 碼英數字或連字號，且不能只有連字號。")
        return plate
#實際分配車位
    def _assign(self, plate, now):
        index = self.spaces.index(None)
        record = ParkingRecord(plate, index + 1, now)
        self.spaces[index] = plate
        self.vehicles[plate] = record
        return record
#車輛入場
    def enter(self, plate):
        plate = self.normalize_plate(plate)
        if plate in self.vehicles or plate in self.waiting:
            raise ValueError("此車牌已停放或已在候車佇列中。")
        if None not in self.spaces:
            self.waiting.append(plate)
            return None
        return self._assign(plate, self._clock())
#車輛離場
    def leave(self, plate):
        plate = self.normalize_plate(plate)
        if plate not in self.vehicles:
            if plate in self.waiting:
                raise ValueError("此車輛仍在候車，尚未入場，無法辦理離場。")
            raise ValueError("查無此停放車輛。")
        record = self.vehicles[plate]
        now = self._clock()
        seconds = (now - record.entry_time).total_seconds()
        if seconds < 0:
            raise ValueError("系統時間早於入場時間，請確認時間後重試。")
        # 不足一小時進位；立即離場也以一小時計費。
        hours = max(1, ceil(seconds / 3600))
        self.spaces[record.space - 1] = None
        del self.vehicles[plate]
        admitted = None
        if self.waiting:
            admitted = self.waiting.popleft()
            # 候車不計費，實際補位時才記錄入場時間。
            self._assign(admitted, now)
        return ExitResult(plate, record.space, seconds, hours,
                          hours * self.HOURLY_RATE, admitted)
#候車時間因此不計費

#搜尋停放車輛
    def search(self, plate):
        return self.vehicles.get(self.normalize_plate(plate))

    def waiting_position(self, plate):
        plate = self.normalize_plate(plate)
        try:
            return self.waiting.index(plate) + 1
        except ValueError:
            return None

    def status(self):
        # 回傳副本，避免介面端意外修改核心資料。
        return {"spaces": self.spaces.copy(), "used": len(self.vehicles),
                "available": self.spaces.count(None), "waiting": list(self.waiting)}
