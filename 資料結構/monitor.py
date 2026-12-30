"""唯讀遠端監控：只轉送本機停車狀態，不提供入離場 API。"""
import argparse
import hmac
import json
import secrets
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / 'static'
ACCESS_FILE = ROOT / '.monitor-access.json'


def load_access_code(path=ACCESS_FILE):
    if path.exists():
        code = json.loads(path.read_text(encoding='utf-8'))['access_code']
        if not isinstance(code, str) or len(code) < 24:
            raise ValueError('監控存取碼格式不正確。')
        return code
    code = secrets.token_urlsafe(24)
    with path.open('x', encoding='utf-8') as file:
        json.dump({'access_code': code}, file, indent=2)
    return code


def read_source(port):
    # 來源固定為 loopback；不依遠端請求決定代理目標，也不沿用系統代理。
    opener = build_opener(ProxyHandler({}))
    with opener.open(f'http://127.0.0.1:{port}/api/status', timeout=4) as response:
        data = json.load(response)
    records = []
    for record in data['records']:
        records.append({'plate': record['plate'], 'space': record['space'],
                        'entry_time': record['entry_time'],
                        'entry_epoch_ms': round(datetime.fromisoformat(record['entry_time']).timestamp() * 1000)})
    return {'spaces': data['spaces'], 'used': data['used'], 'available': data['available'],
            'waiting': data['waiting'], 'records': records,
            'server_epoch_ms': round(time.time() * 1000)}


def make_monitor_handler(access_code, source_port=8000, reader=None):
    get_status = reader or (lambda: read_source(source_port))

    class MonitorHandler(BaseHTTPRequestHandler):
        def send_body(self, body, content_type, status=200):
            self.send_response(status)
            self.send_header('Content-Type', content_type + '; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            self.send_header('Referrer-Policy', 'no-referrer')
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            self.end_headers()
            self.wfile.write(body)

        def send_json(self, data, status=200):
            self.send_body(json.dumps(data, ensure_ascii=False).encode('utf-8'), 'application/json', status)

        def do_GET(self):
            path = urlsplit(self.path).path
            if path == '/health':
                self.send_json({'app': 'parking-monitor', 'version': 1})
                return
            if path == '/api/status':
                supplied = self.headers.get('Authorization', '')
                expected = 'Bearer ' + access_code
                if not hmac.compare_digest(supplied.encode('utf-8'), expected.encode('utf-8')):
                    self.send_json({'error': '請輸入正確的監控存取碼。'}, 401)
                    return
                try:
                    self.send_json(get_status())
                except (URLError, OSError, ValueError, KeyError, TypeError):
                    self.send_json({'error': '管理端暫時無法連線，請確認本機 python web.py 持續執行。'}, 503)
                return
            assets = {'/': ('monitor.html', 'text/html'), '/monitor': ('monitor.html', 'text/html'),
                      '/monitor.css': ('monitor.css', 'text/css'), '/monitor.js': ('monitor.js', 'text/javascript')}
            asset = assets.get(path)
            if asset is None:
                self.send_json({'error': '找不到此監控頁面。'}, 404)
                return
            self.send_body((STATIC / asset[0]).read_bytes(), asset[1])

        def do_POST(self):
            self.send_json({'error': '監控端僅供查看，不提供資料修改。'}, 405)

        do_PUT = do_POST
        do_PATCH = do_POST
        do_DELETE = do_POST

    return MonitorHandler


def main():
    import sys
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description='啟動具存取碼的唯讀停車監控端。')
    parser.add_argument('--port', type=int, default=8001)
    parser.add_argument('--source-port', type=int, default=8000)
    args = parser.parse_args()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), make_monitor_handler(load_access_code(), args.source_port))
    print(f'唯讀監控已啟動：http://127.0.0.1:{args.port}', flush=True)
    print(f'存取碼儲存在 {ACCESS_FILE}；停車管理端需持續執行。', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
