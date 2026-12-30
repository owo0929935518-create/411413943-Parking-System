"""測試真實 HTTP 請求與 Python 停車場整合。"""
import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import HTTPServer
from parking import ParkingLot
from web import make_handler


class WebTests(unittest.TestCase):
    def setUp(self):
        self.server = HTTPServer(("127.0.0.1", 0), make_handler(ParkingLot()))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=5)

    def tearDown(self):
        self.connection.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, method, path, data=None, raw=None, headers=None):
        body = raw if raw is not None else json.dumps(data) if data is not None else None
        self.connection.request(method, path, body, headers or {"Content-Type": "application/json"})
        response = self.connection.getresponse()
        payload = response.read().decode("utf-8")
        return response.status, payload

    def test_page_and_assets(self):
        for path, marker in (("/", "手寫車牌拍攝辨識"), ("/style.css", ".parking-grid"), ("/app.js", "/api/status"), ("/camera.js", "getUserMedia"), ("/handwriting.js", "new Worker"), ("/handwriting-worker.js", "PP-OCRv5_mobile_rec_onnx"), ("/handwriting-labels.json", '""')):
            status, body = self.request("GET", path)
            self.assertEqual(status, 200)
            self.assertIn(marker, body)

    def test_initial_status(self):
        status, body = self.request("GET", "/api/status")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["available"], 10)

    def test_entry_search_exit(self):
        status, body = self.request("POST", "/api/enter", {"plate": " abc-123 "})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["record"]["space"], 1)
        status, body = self.request("GET", "/api/search?plate=abc-123")
        self.assertEqual(json.loads(body)["record"]["plate"], "ABC-123")
        status, body = self.request("POST", "/api/leave", {"plate": "ABC-123"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["result"]["fee"], 30)

    def test_queue_and_auto_admit(self):
        for i in range(12):
            self.assertEqual(self.request("POST", "/api/enter", {"plate": f"CAR-{i}"})[0], 200)
        _, body = self.request("GET", "/api/search?plate=CAR-11")
        self.assertEqual(json.loads(body)["position"], 2)
        _, body = self.request("POST", "/api/leave", {"plate": "CAR-0"})
        self.assertEqual(json.loads(body)["result"]["admitted_plate"], "CAR-10")
        _, body = self.request("GET", "/api/status")
        state = json.loads(body)
        self.assertEqual(state["spaces"][0], "CAR-10")
        self.assertEqual(state["waiting"], ["CAR-11"])

    def test_validation_and_duplicate(self):
        for data in ({}, {"plate": ""}, {"plate": "A B"}, {"plate": None}, []):
            self.assertEqual(self.request("POST", "/api/enter", data)[0], 400)
        self.request("POST", "/api/enter", {"plate": "A"})
        status, body = self.request("POST", "/api/enter", {"plate": "a"})
        self.assertEqual(status, 400)
        self.assertIn("已停放", json.loads(body)["error"])
        self.assertEqual(self.request("POST", "/api/leave", {"plate": "UNKNOWN"})[0], 400)

    def test_bad_json(self):
        self.assertEqual(self.request("POST", "/api/enter", raw="{broken")[0], 400)
        self.assertEqual(self.request("POST", "/api/enter", raw="{}", headers={"Content-Type":"text/plain"})[0], 400)

    def test_missing_page_and_source_not_exposed(self):
        for path in ("/missing", "/parking.py", "/../parking.py"):
            self.assertEqual(self.request("GET", path)[0], 404)

    def test_cross_origin_rejected(self):
        status, _ = self.request("POST", "/api/enter", {"plate":"A"},
                                 headers={"Content-Type":"application/json", "Origin":"http://example.com"})
        self.assertEqual(status, 403)


if __name__ == "__main__":
    unittest.main()
