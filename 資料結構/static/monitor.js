/* 遠端只讀取 /api/status；存取碼僅保留於目前分頁。 */
(() => {
  const $ = id => document.getElementById(id);
  let token = '', loading = false, controller = null, state = null, syncedAt = 0;
  try { token = sessionStorage.getItem('parking-monitor-code') || ''; } catch {}
  function remember(value) {
    try { if (value) sessionStorage.setItem('parking-monitor-code', value); else sessionStorage.removeItem('parking-monitor-code'); } catch {}
  }
  function element(tag, text, className) {
    const node = document.createElement(tag); node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function elapsed(record) {
    const seconds = Math.max(0, Math.floor((state.server_epoch_ms + performance.now() - syncedAt - record.entry_epoch_ms) / 1000));
    const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60);
    return hours ? `${hours} 小時 ${minutes % 60} 分` : `${minutes} 分鐘`;
  }
  function drawRecords() {
    if (!state) return;
    const query = $('filter').value.trim().toUpperCase();
    const records = state.records.filter(r => r.plate.includes(query)).sort((a, b) => a.space - b.space);
    $('records').replaceChildren();
    for (const record of records) {
      const row = document.createElement('tr');
      row.append(element('td', record.plate), element('td', 'P' + String(record.space).padStart(2, '0')),
        element('td', new Date(record.entry_epoch_ms).toLocaleString('zh-TW', {hour12: false})), element('td', elapsed(record)));
      $('records').append(row);
    }
    if (!records.length) {
      const row = document.createElement('tr'), cell = element('td', query ? '找不到符合的車牌。' : '目前沒有停放車輛。');
      cell.colSpan = 4; row.append(cell); $('records').append(row);
    }
  }
  function draw() {
    $('total').textContent = state.spaces.length; $('available').textContent = state.available;
    $('used').textContent = state.used; $('waiting-count').textContent = state.waiting.length;
    $('usage').textContent = '使用率 ' + Math.round(state.used / state.spaces.length * 100) + '%';
    $('availability').textContent = state.available ? '可立即停放' : '目前滿位';
    const records = new Map(state.records.map(record => [record.plate, record]));
    $('spaces').replaceChildren();
    state.spaces.forEach((plate, index) => {
      const spot = element('div', '', plate ? 'spot busy' : 'spot');
      spot.append(element('span', 'P' + String(index + 1).padStart(2, '0')), element('span', plate ? '▰' : 'P', 'car'),
        element('strong', plate || '可停放'), element('small', plate && records.has(plate) ? '已停 ' + elapsed(records.get(plate)) : '空位'));
      $('spaces').append(spot);
    });
    $('queue').replaceChildren();
    state.waiting.forEach((plate, index) => {
      const item = document.createElement('li');
      item.append(element('span', index + 1, 'queue-number'), element('strong', plate), element('small', index ? '等候中' : '下一位入場'));
      $('queue').append(item);
    });
    if (!state.waiting.length) $('queue').append(element('li', '目前沒有候車車輛。', 'empty'));
    drawRecords();
  }
  function showLogin(message = '') {
    $('login').hidden = false; $('dashboard').hidden = true; $('login-error').textContent = message;
  }
  async function refresh() {
    if (loading || !token) return;
    loading = true; $('refresh').disabled = true; $('connect').disabled = true;
    const requestToken = token;
    controller = new AbortController();
    const timer = setTimeout(() => controller?.abort(), 8000);
    try {
      const response = await fetch('/api/status', {headers: {Authorization: 'Bearer ' + requestToken}, cache: 'no-store', signal: controller.signal});
      const data = await response.json();
      if (token !== requestToken) return;
      if (response.status === 401) { token = ''; remember(''); showLogin('存取碼不正確，請重新輸入。'); return; }
      if (!response.ok) throw new Error(data.error || '無法更新監控資料。');
      state = data; syncedAt = performance.now(); remember(token);
      $('login').hidden = true; $('dashboard').hidden = false; $('login-error').textContent = '';
      $('alert').hidden = true; $('live-data').className = '';
      $('connection').textContent = '● 即時連線中'; $('connection').className = 'online';
      $('updated').textContent = '最後更新 ' + new Date(data.server_epoch_ms).toLocaleTimeString('zh-TW', {hour12: false});
      draw();
    } catch (error) {
      if (token !== requestToken) return;
      const message = error.name === 'AbortError' ? '連線逾時，正在等待重新連線。' : error.message;
      if ($('dashboard').hidden) $('login-error').textContent = message;
      $('connection').textContent = '● 連線中斷'; $('connection').className = 'offline';
      $('alert').hidden = false; $('alert').textContent = message + ' 目前顯示最後一次成功更新的資料。';
      $('live-data').className = 'stale';
    } finally {
      clearTimeout(timer); controller = null; loading = false;
      $('refresh').disabled = false; $('connect').disabled = false;
    }
  }
  $('login-form').addEventListener('submit', event => {
    event.preventDefault(); if (loading) return;
    token = $('access-code').value.trim(); refresh();
  });
  $('logout').addEventListener('click', () => {
    token = ''; remember(''); controller?.abort(); state = null;
    $('access-code').value = ''; showLogin();
  });
  $('refresh').addEventListener('click', refresh);
  $('filter').addEventListener('input', drawRecords);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 2000);
  if (token) refresh();
})();
