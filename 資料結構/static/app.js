/* 網頁只負責呈現；車位、字典與 FIFO 佇列由 Python 管理。 */
const $ = (id) => document.getElementById(id);
let busy = false;
const car = '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="m10 19 4-10h20l4 10M8 20h32v17H8zM14 37v4m20-4v4M16 25h16M12 30h5m14 0h5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
async function api(path, data) {
  const response = await fetch(path, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '操作失敗，請稍後再試。');
  return result;
}
function showMessage(message, error = false) {
  $('feedback').hidden = false;
  $('feedback').className = error ? 'feedback error' : 'feedback';
  $('feedback').textContent = message;
}
function formatTime(value) {
  return new Date(value).toLocaleTimeString('zh-TW', {hour12: false, hour:'2-digit', minute:'2-digit'});
}
async function refresh() {
  const state = await api('/api/status');
  $('connection').textContent = '系統運作中';
  $('total').textContent = state.spaces.length;
  $('available').textContent = state.available;
  $('used').textContent = state.used;
  $('usage').textContent = '使用率 ' + Math.round(state.used / state.spaces.length * 100) + '%';
  $('waiting-count').textContent = state.waiting.length;
  const records = new Map(state.records.map(r => [r.plate, r]));
  $('spaces').replaceChildren();
  state.spaces.forEach((plate, i) => {
    const spot = document.createElement(plate ? 'button' : 'div');
    spot.className = plate ? 'spot busy' : 'spot';
    const number = String(i + 1).padStart(2, '0');
    const label = document.createElement('span');
    label.className = 'number'; label.textContent = 'P' + number;
    const icon = document.createElement('span'); icon.innerHTML = car;
    const name = document.createElement('span');
    name.className = 'plate'; name.textContent = plate || '可停放';
    spot.append(label, icon, name);
    if (plate) {
      const time = document.createElement('span');
      time.className = 'time'; time.textContent = formatTime(records.get(plate).entry_time) + ' 入場';
      spot.append(time);
      spot.type = 'button';
      spot.setAttribute('aria-label', '車位 ' + number + '，' + plate + '，點選帶入車牌');
      spot.addEventListener('click', () => {
        $('plate').value = plate;
        $('plate').focus();
      });
    }
    $('spaces').append(spot);
  });
  $('queue').replaceChildren();
  if (!state.waiting.length) {
    const empty = document.createElement('li');
    empty.className = 'empty'; empty.textContent = '目前沒有候車車輛，車道暢通。';
    $('queue').append(empty);
  }
  state.waiting.forEach((plate, i) => {
    const item = document.createElement('li');
    const number = document.createElement('span'); number.className = 'queue-number'; number.textContent = i + 1;
    const name = document.createElement('span'); name.className = 'queue-name'; name.textContent = plate;
    const status = document.createElement('span'); status.className = 'queue-status'; status.textContent = i === 0 ? '下一位入場' : '等候中';
    item.append(number, name, status); $('queue').append(item);
  });
}
async function operate(action) {
  if (busy || !$('vehicle-form').reportValidity()) return false;
  busy = true; $('enter').disabled = true; $('leave').disabled = true;
  try {
    const data = await api('/api/' + action, {plate: $('plate').value});
    if (action === 'enter') {
      showMessage(data.record
        ? data.plate + ' 入場成功！\n停放車位：' + String(data.record.space).padStart(2, '0')
        : data.plate + ' 已加入候車佇列。\n目前順位：第 ' + data.position + ' 位');
    } else {
      const r = data.result;
      let message = r.plate + ' 已離場\n停車時間：' + (r.duration_seconds / 60).toFixed(2) + ' 分鐘\n計費：' + r.billed_hours + ' 小時，應付 NT$ ' + r.fee;
      if (r.admitted_plate) message += '\n自動補位：' + r.admitted_plate + ' → 車位 ' + String(r.space).padStart(2, '0');
      showMessage(message);
    }
    $('plate').value = '';
    $('search-result').hidden = true;
    await refresh();
    return true;
  } catch (error) {
    showMessage(error.message, true);
    return false;
  } finally {
    busy = false; $('enter').disabled = false; $('leave').disabled = false;
  }
}
$('vehicle-form').addEventListener('submit', event => {event.preventDefault(); operate('enter');});
$('leave').addEventListener('click', () => operate('leave'));
$('search-form').addEventListener('submit', async event => {
  event.preventDefault();
  const result = $('search-result');
  result.hidden = false;
  try {
    const data = await api('/api/search?plate=' + encodeURIComponent($('search-plate').value));
    result.textContent = data.record
      ? data.record.plate + '｜車位 ' + String(data.record.space).padStart(2, '0') + '\n入場時間：' + new Date(data.record.entry_time).toLocaleString('zh-TW', {hour12:false})
      : data.position ? '候車中，目前順位：第 ' + data.position + ' 位' : '查無此車牌。';
  } catch (error) { result.textContent = error.message; }
});
async function sync() {
  try { await refresh(); }
  catch { $('connection').textContent = '連線中斷'; showMessage('無法連線至伺服器，請確認 python web.py 仍在執行。', true); }
}
sync();
setInterval(() => {if (!busy) sync();}, 5000);
