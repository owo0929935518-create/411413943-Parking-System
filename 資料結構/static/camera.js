/* 攝影機與螢幕影像只在瀏覽器內 OCR；辨識後沿用既有 Python API。 */
(() => {
  let stream = null, scanning = false, opening = false, reviewPending = false, applying = false;
  let generation = 0, settingsVersion = 0;
  let detectedKey = '', detectedCount = 0, lastPhotoKey = '', emptyFrames = 0;
  const handled = new Set();
  const video = $('camera');
  const status = message => { $('camera-status').textContent = message; };

  // 整理手寫字之間的空白，不猜測 O/0、I/1 或遺失的連字號。
  function candidates(text) {
    return [...new Set(text.toUpperCase().split(/\r?\n/).map(line =>
      line.replace(/\s/g, '').replace(/[–—]/g, '-')
    ).filter(plate => /^[A-Z0-9]{2,4}-?[A-Z0-9]{2,4}$/.test(plate)
      && /[A-Z]/.test(plate) && /[0-9]/.test(plate)))];
  }

  function resetAgreement() {
    settingsVersion++; reviewPending = false;
    detectedKey = ''; detectedCount = 0; lastPhotoKey = ''; emptyFrames = 0;
    $('handwriting-review').hidden = true;
    $('handwriting-confirm').disabled = true;
    $('handwriting-plate').value = '';
  }
  function region() {
    const x = Number($('crop-x').value) / 100, y = Number($('crop-y').value) / 100;
    return { x, y, w: Math.min(Number($('crop-width').value) / 100, 1 - x),
      h: Math.min(Number($('crop-height').value) / 100, 1 - y) };
  }
  function updateGuide() {
    resetAgreement();
    const r = region(), guide = $('camera-guide');
    Object.assign(guide.style, {left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%'});
    $('crop-summary').textContent = `辨識範圍：左 ${Math.round(r.x * 100)}%、上 ${Math.round(r.y * 100)}%、寬 ${Math.round(r.w * 100)}%、高 ${Math.round(r.h * 100)}%`;
  }
  for (const id of ['crop-x', 'crop-y', 'crop-width', 'crop-height']) $(id).addEventListener('input', updateGuide);
  updateGuide();
  function sizePreview() {
    if (video.videoWidth && video.videoHeight) $('camera-preview').style.aspectRatio = video.videoWidth + ' / ' + video.videoHeight;
  }
  video.addEventListener('loadedmetadata', sizePreview);
  video.addEventListener('resize', sizePreview);

  function stop() {
    generation++;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null; video.srcObject = null;
    resetAgreement(); handled.clear();
    $('camera-auto').checked = false;
    $('camera-start').disabled = opening;
    $('camera-stop').disabled = true;
    $('camera-scan').disabled = true;
    status('影像來源已關閉。');
  }

  async function applyPlate(plate, action, token = generation) {
    if (applying || busy) { status('正在處理車輛操作，請稍候再試。'); return; }
    $('plate').value = plate;
    if (action === 'fill') {
      reviewPending = false; $('handwriting-confirm').disabled = true;
      status('已帶入 ' + plate + '。可按車輛入場或車輛離場完成操作。'); return;
    }
    applying = true; reviewPending = false; handled.add(plate);
    $('handwriting-confirm').disabled = true;
    try {
      const ok = await operate(action);
      if (token !== generation) return;
      if (ok) status(plate + (action === 'enter' ? ' 已辦理入場；有空位時會出現在車位區，滿位則加入候車佇列。' : ' 已辦理離場並更新車位。'));
      else {
        reviewPending = true; $('handwriting-confirm').disabled = false;
        status(plate + ' 辦理失敗，請查看「車輛進出管理」的操作訊息。修正後可手動重試，不會自動重送。');
      }
    } finally { applying = false; }
  }

  $('handwriting-confirm').addEventListener('click', async () => {
    if (!reviewPending) return;
    const text = $('handwriting-plate').value;
    const plates = candidates(text);
    if (plates.length !== 1) { status('請輸入一組 4 至 8 碼英數混合車牌，可含一個連字號。'); return; }
    const plate = plates[0];
    await applyPlate(plate, $('camera-action').value);
  });

  function showReview(results) {
    $('handwriting-review').hidden = false;
    $('handwriting-raw').textContent = results.map((r, i) =>
      (i === 0 ? '原圖：' : '增強圖：') + (r.text || '（未讀到文字）')).join('\n');
    const found = [...new Set(results.flatMap(r => candidates(r.text)))];
    $('handwriting-options').replaceChildren();
    for (const plate of found) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'secondary'; button.textContent = plate;
      button.addEventListener('click', () => { $('handwriting-plate').value = plate; });
      $('handwriting-options').append(button);
    }
    $('handwriting-plate').value = found.length === 1 ? found[0] : '';
    $('handwriting-confirm').disabled = false;
    reviewPending = true;
    status(found.length === 1 ? '手寫辨識完成，請核對或修正後按確認執行所選動作。'
      : '請查看兩次讀到的文字，點選候選車牌或手動修正，再按確認執行所選動作。');
  }

  async function start() {
    if (opening) return;
    stop();
    opening = true; $('camera-start').disabled = true; $('camera-stop').disabled = false;
    const token = ++generation;
    const screen = $('capture-source').value === 'screen';
    try {
      const media = navigator.mediaDevices;
      if (screen ? !media?.getDisplayMedia : !media?.getUserMedia) throw new Error('此來源不受支援，請使用桌面版 Chrome 或 Edge，從 http://127.0.0.1:8000 開啟。');
      status(screen ? '請選擇分享螢幕、視窗或分頁…' : '正在要求攝影機權限…');
      const acquired = await (screen
        ? media.getDisplayMedia({video: true, audio: false})
        : media.getUserMedia({video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}}, audio: false}));
      if (token !== generation) { acquired.getTracks().forEach(t => t.stop()); return; }
      stream = acquired; video.srcObject = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => { if (token === generation) stop(); });
      await video.play();
      if (token !== generation) return;
      sizePreview();
      $('camera-stop').disabled = false; $('camera-scan').disabled = scanning;
      $('camera-auto').checked = true;
      status((screen ? '螢幕擷取' : '攝影機') + '已開啟。將手寫車牌放入綠框並保持穩定，偵測到文字後會自動拍攝。');
    } catch (error) {
      if (token !== generation) return;
      stop();
      status(error.name === 'NotAllowedError' ? '未取得影像權限或已取消選擇，請按開啟來源重試。' : '無法開啟影像：' + error.message);
    } finally {
      opening = false; $('camera-start').disabled = false;
      if (!stream) $('camera-stop').disabled = true;
    }
  }
  $('camera-start').addEventListener('click', start);
  $('capture-source').addEventListener('change', () => { stop(); status('來源已切換，請按開啟來源。'); });

  function capture() {
    const r = region(), canvas = document.createElement('canvas');
    const sw = video.videoWidth * r.w, sh = video.videoHeight * r.h;
    if (!sw || !sh) throw new Error('影像尚未準備完成');
    canvas.width = Math.min(1800, Math.max(800, Math.round(sw)));
    canvas.height = Math.max(1, Math.round(canvas.width * sh / sw));
    // 限制細長範圍的總像素量。
    if (canvas.height > 1800) { canvas.width = Math.max(1, Math.round(canvas.width * 1800 / canvas.height)); canvas.height = 1800; }
    canvas.getContext('2d').drawImage(video, video.videoWidth * r.x, video.videoHeight * r.y, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function publishCapture(image) {
    const canvas = $('capture-image');
    canvas.width = image.width; canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
    $('capture-result').hidden = false;
  }
  function textKey(results) {
    return [...new Set(results.map(r => r.text.toUpperCase().replace(/\s/g, '').replace(/[–—]/g, '-'))
      .filter(text => (text.match(/[A-Z0-9]/g) || []).length >= 2))].sort().join('|');
  }
  function enhance(original) {
    const canvas = document.createElement('canvas');
    canvas.width = original.width; canvas.height = original.height;
    const ctx = canvas.getContext('2d'); ctx.drawImage(original, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const histogram = new Uint32Array(256);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const gray = Math.round(.299 * pixels.data[i] + .587 * pixels.data[i + 1] + .114 * pixels.data[i + 2]);
      histogram[gray]++; pixels.data[i] = gray;
    }
    const count = canvas.width * canvas.height;
    let low = 0, high = 255, sum = 0;
    while (low < 254 && (sum += histogram[low]) < count * .02) low++;
    sum = 0;
    while (high > low + 1 && (sum += histogram[high]) < count * .02) high--;
    for (let i = 0; i < pixels.data.length; i += 4) {
      const gray = Math.max(0, Math.min(255, Math.round((pixels.data[i] - low) * 255 / (high - low))));
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = gray;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }

  async function scan(continuous = false) {
    if (!stream || scanning || applying || busy || video.readyState < 2 || (continuous && reviewPending)) return;
    scanning = true; $('camera-scan').disabled = true;
    const token = generation;
    const version = settingsVersion;
    const action = $('camera-action').value;
    try {
      status(continuous ? '正在偵測綠框內的手寫文字…' : '正在準備手寫辨識，首次下載模型需要較長時間…');
      reviewPending = false;
      $('handwriting-review').hidden = true;
      $('handwriting-confirm').disabled = true;
      const canvas = capture();
      if (!continuous) publishCapture(canvas);
      const enhanced = enhance(canvas);
      const results = await window.HandwritingOCR.recognize([canvas, enhanced], message => {
        if (token === generation && version === settingsVersion) status(message);
      });
      if (token !== generation || version !== settingsVersion) return;
      const found = [...new Set(results.flatMap(r => candidates(r.text)))];
      if (continuous) {
        const key = textKey(results);
        if (!key) {
          detectedKey = ''; detectedCount = 0;
          if (++emptyFrames >= 2) lastPhotoKey = '';
          status('等待文字出現。請將單行手寫車牌放入綠框。'); return;
        }
        emptyFrames = 0;
        if (key === lastPhotoKey || (found.length === 1 && handled.has(found[0]))) {
          status('這張車牌已拍攝或處理，請換下一張。'); return;
        }
        detectedCount = key === detectedKey ? detectedCount + 1 : 1; detectedKey = key;
        if (detectedCount < 2) { status('已偵測到文字，請保持穩定，確認後自動拍攝…'); return; }
        lastPhotoKey = key;
        publishCapture(canvas);
      }
      showReview(results);
      const agreed = found.length === 1 && results.length >= 2
        && results.every(result => { const plates = candidates(result.text); return plates.length === 1 && plates[0] === found[0]; });
      if (agreed && action !== 'fill') {
        if (continuous && handled.has(found[0])) return;
        await applyPlate(found[0], action, token);
      } else if (continuous) {
        status('已偵測到文字並自動拍攝。' + (agreed ? '請核對後帶入車牌。' : '辨識結果有歧義，請選擇或修正車牌後按確認。'));
      }
    } catch (error) {
      if (token === generation && version === settingsVersion) {
        $('camera-auto').checked = false;
        status('辨識失敗：' + error.message + '。可按拍攝辨識重試。');
      }
    } finally {
      scanning = false; $('camera-scan').disabled = !stream;
    }
  }
  $('camera-stop').addEventListener('click', stop);
  $('camera-scan').addEventListener('click', () => scan(false));
  $('camera-auto').addEventListener('change', resetAgreement);
  $('camera-action').addEventListener('change', resetAgreement);
  setInterval(() => { if ($('camera-auto').checked) scan(true); }, 2000);
  window.addEventListener('pagehide', () => { stop(); window.HandwritingOCR.dispose(); });
})();
