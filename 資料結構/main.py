"""智慧停車場終端機介面；網站請執行 python web.py。"""
from parking import ParkingLot


def show_status(lot):
    state = lot.status()
    print("\n【車位使用狀態】")
    for number, plate in enumerate(state["spaces"], 1):
        print(f"車位 {number:02d}：{plate or '空位'}")
    print(f"已使用：{state['used']}｜剩餘：{state['available']}｜候車：{len(state['waiting'])}")


def main():
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    lot = ParkingLot()
    print("智慧停車場管理系統｜10 個車位｜每小時 30 元，不足一小時進位")
    show_status(lot)
    while True:
        try:
            print("\n1. 車輛入場\n2. 車輛離場\n3. 車位查詢\n4. 車牌搜尋\n5. 候車佇列\n0. 結束程式")
            choice = input("請選擇功能：").strip()
            if choice == "0":
                print("系統已結束。")
                break
            if choice == "1":
                plate = input("請輸入車牌：")
                record = lot.enter(plate)
                if record:
                    print(f"{record.plate} 入場成功，車位 {record.space:02d}，入場時間 {record.entry_time:%Y-%m-%d %H:%M:%S}")
                else:
                    print(f"已加入候車佇列，順位：{lot.waiting_position(plate)}")
            elif choice == "2":
                result = lot.leave(input("請輸入離場車牌："))
                print(f"{result.plate} 已離場，停車 {result.duration_seconds / 60:.2f} 分鐘，計費 {result.billed_hours} 小時，應付 {result.fee} 元。")
                if result.admitted_plate:
                    print(f"自動補位：{result.admitted_plate} → 車位 {result.space:02d}")
            elif choice == "3":
                show_status(lot)
            elif choice == "4":
                plate = input("請輸入搜尋車牌：")
                record = lot.search(plate)
                if record:
                    print(f"車牌：{record.plate}｜車位：{record.space:02d}｜入場時間：{record.entry_time:%Y-%m-%d %H:%M:%S}")
                else:
                    position = lot.waiting_position(plate)
                    print(f"候車中，順位：{position}" if position else "查無此車牌。")
            elif choice == "5":
                waiting = lot.status()["waiting"]
                print("【候車順序 FIFO】")
                if not waiting:
                    print("目前沒有候車車輛。")
                for number, plate in enumerate(waiting, 1):
                    print(f"{number}. {plate}")
            else:
                print("無效選項，請輸入 0 至 5。")
        except ValueError as error:
            print(f"操作失敗：{error}")
        except (EOFError, KeyboardInterrupt):
            print("\n系統已結束。")
            break


if __name__ == "__main__":
    main()
