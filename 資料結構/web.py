"""本機網站伺服器：沿用 parking.py，不需額外安裝套件。"""
import json
from dataclasses import asdict
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from parking import ParkingLot

STATIC = Path(__file__).parent / "static"


def make_handler(lot):
    # 每個伺服器共用一個停車場；HTTPServer 依序處理操作，避免重複分配。
    class Handler(BaseHTTPRequestHandler):
        def send_json(self, data, status=200):
            body = json.dumps(data, ensure_ascii=False, default=self.encode_time).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        @staticmethod
        def encode_time(value):
            if isinstance(value, datetime):
                return value.isoformat(timespec="seconds")
            raise TypeError("不支援的資料型別。")

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path == "/api/status":
                data = lot.status()
                data["records"] = [asdict(record) for record in lot.vehicles.values()]
                self.send_json(data)
            elif url.path == "/api/search":
                try:
                    plate = parse_qs(url.query).get("plate", [""])[0]
                    record = lot.search(plate)
                    self.send_json({"record": asdict(record) if record else None,
                                    "position": lot.waiting_position(plate)})
                except ValueError as error:
                    self.send_json({"error": str(error)}, 400)
            else:
                # 明確列出可提供的靜態檔案，避免讀取專案原始碼。
                assets = {"/": ("index.html", "text/html"),
                          "/style.css": ("style.css", "text/css"),
                          "/app.js": ("app.js", "text/javascript"),
                          "/camera.js": ("camera.js", "text/javascript"),
                          "/handwriting.js": ("handwriting.js", "text/javascript"),
                          "/handwriting-labels.json": ("handwriting-labels.json", "application/json"),
                          "/handwriting-worker.js": ("handwriting-worker.js", "text/javascript")}
                asset = assets.get(url.path)
                if asset is None:
                    self.send_json({"error": "找不到此頁面。"}, 404)
                    return
                body = (STATIC / asset[0]).read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", asset[1] + "; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(body)

        def do_POST(self):
            path = urlsplit(self.path).path
            if path not in ("/api/enter", "/api/leave"):
                self.send_json({"error": "找不到此操作。"}, 404)
                return
            # 網頁與 API 使用同一來源，拒絕其他網站發出的操作請求。
            origin = self.headers.get("Origin")
            if origin and origin != "http://" + self.headers.get("Host", ""):
                self.send_json({"error": "不允許跨來源操作。"}, 403)
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 4096:
                    raise ValueError("請求長度不正確。")
                body = self.rfile.read(length)
                if self.headers.get_content_type() != "application/json":
                    raise ValueError("請使用 JSON 格式。")
                data = json.loads(body.decode("utf-8"))
                if not isinstance(data, dict):
                    raise ValueError("請提供 JSON 物件。")
                plate = lot.normalize_plate(data.get("plate"))
                if path == "/api/enter":
                    record = lot.enter(plate)
                    self.send_json({"record": asdict(record) if record else None,
                                    "position": lot.waiting_position(plate), "plate": plate})
                else:
                    self.send_json({"result": asdict(lot.leave(plate))})
            except (ValueError, UnicodeDecodeError) as error:
                self.send_json({"error": str(error)}, 400)

    return Handler


def main():
    import sys
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        server = HTTPServer(("127.0.0.1", 8000), make_handler(ParkingLot()))
    except OSError as error:
        print(f"無法啟動網站：{error}。請確認 8000 連接埠未被使用。")
        return
    print("智慧停車場網站已啟動：http://127.0.0.1:8000")
    print("請保留此終端機；按 Ctrl+C 停止。停止後停車資料將清除。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n網站已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
