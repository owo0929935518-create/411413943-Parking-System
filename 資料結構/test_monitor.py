import json
import threading
import unittest
from datetime import datetime
from http.client import HTTPConnection
from http.server import HTTPServer, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from uuid import uuid4

from monitor import load_access_code, make_monitor_handler, read_source
from parking import ParkingLot
from web import make_handler


class MonitorTests(unittest.TestCase):
    def setUp(self):
        self.code = 'test-monitor-access-code-long-enough'
        self.data = {'spaces': ['FCG-886', None], 'used': 1, 'available': 1, 'waiting': [],
                     'records': [{'plate': 'FCG-886', 'space': 1, 'entry_epoch_ms': 1}], 'server_epoch_ms': 60000}
        self.reads = 0
        def reader():
            self.reads += 1
            return self.data
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), make_monitor_handler(self.code, reader=reader))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, method, path, code=None):
        connection = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        headers = {'Authorization': 'Bearer ' + code} if code else {}
        connection.request(method, path, headers=headers)
        response = connection.getresponse()
        status, headers, body = response.status, dict(response.getheaders()), response.read().decode('utf-8')
        connection.close()
        return status, headers, body

    def test_shell_is_public_but_parking_data_requires_code(self):
        self.assertEqual(self.request('GET', '/')[0], 200)
        for code in (None, 'wrong'):
            status, _, body = self.request('GET', '/api/status', code)
            self.assertEqual(status, 401)
            self.assertNotIn('FCG-886', body)
        self.assertEqual(self.reads, 0)

    def test_authorized_data_refreshes_without_cache(self):
        status, headers, body = self.request('GET', '/api/status', self.code)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['spaces'][0], 'FCG-886')
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.data['spaces'][0] = None
        self.assertIsNone(json.loads(self.request('GET', '/api/status', self.code)[2])['spaces'][0])

    def test_no_mutations_or_source_files_are_exposed(self):
        for method in ('POST', 'PUT', 'PATCH', 'DELETE'):
            self.assertEqual(self.request(method, '/api/enter', self.code)[0], 405)
        for path in ('/api/search', '/api/leave', '/camera.js', '/web.py', '/.monitor-access.json', '/../monitor.py'):
            self.assertEqual(self.request('GET', path, self.code)[0], 404)
        self.assertEqual(self.reads, 0)

    def test_token_in_url_does_not_authorize(self):
        self.assertEqual(self.request('GET', '/api/status?token=' + self.code)[0], 401)

    def test_assets_have_security_headers(self):
        for path in ('/', '/monitor', '/monitor.css', '/monitor.js'):
            status, headers, body = self.request('GET', path)
            self.assertEqual(status, 200)
            self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
            self.assertIn("frame-ancestors 'none'", headers['Content-Security-Policy'])
            self.assertNotIn(self.code, body)

    def test_source_failure_has_clear_status(self):
        def broken():
            raise URLError('offline')
        self.server.RequestHandlerClass = make_monitor_handler(self.code, reader=broken)
        self.assertEqual(self.request('GET', '/api/status', self.code)[0], 503)

    def test_access_code_survives_restart(self):
        path = Path(__file__).parent / ('.monitor-test-' + uuid4().hex + '.json')
        try:
            code = load_access_code(path)
            self.assertGreaterEqual(len(code), 24)
            self.assertEqual(load_access_code(path), code)
        finally:
            path.unlink(missing_ok=True)

    def test_existing_parking_state_is_mirrored_without_restarting_admin(self):
        lot = ParkingLot(capacity=1, clock=lambda: datetime(2026, 1, 1, 9, 0))
        lot.enter('FCG-886')
        lot.enter('WAIT-1')
        source = HTTPServer(('127.0.0.1', 0), make_handler(lot))
        thread = threading.Thread(target=source.serve_forever, daemon=True)
        thread.start()
        try:
            snapshot = read_source(source.server_port)
            self.assertEqual(snapshot['spaces'], ['FCG-886'])
            self.assertEqual(snapshot['waiting'], ['WAIT-1'])
            self.assertAlmostEqual(snapshot['records'][0]['entry_epoch_ms'], lot.search('FCG-886').entry_time.timestamp()*1000, delta=1)
            lot.leave('FCG-886')
            self.assertEqual(read_source(source.server_port)['spaces'], ['WAIT-1'])
        finally:
            source.shutdown(); source.server_close(); thread.join()


if __name__ == '__main__':
    unittest.main()
