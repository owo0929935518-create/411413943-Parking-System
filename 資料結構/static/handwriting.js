/* 手寫 OCR 的 Worker 橋接；只下載模型，影像不離開瀏覽器。 */
(() => {
  let worker = null, nextId = 0;
  const pending = new Map();
  function dispose(message = '手寫辨識已取消。') {
    if (worker) worker.terminate();
    worker = null;
    for (const job of pending.values()) {
      clearTimeout(job.timer);
      job.reject(new Error(message));
    }
    pending.clear();
  }
  function getWorker() {
    if (worker) return worker;
    worker = new Worker('/handwriting-worker.js', {type: 'module'});
    worker.onmessage = ({data}) => {
      const job = pending.get(data.id);
      if (!job) return;
      if (data.type === 'progress') { job.progress(data.message); return; }
      clearTimeout(job.timer); pending.delete(data.id);
      if (data.type === 'error') job.reject(new Error(data.message));
      else job.resolve(data.results);
    };
    worker.onerror = () => dispose('手寫模型無法載入，請確認網路可連線至 jsDelivr 與 Hugging Face，再按拍攝辨識重試。');
    worker.onmessageerror = () => dispose('手寫辨識資料傳輸失敗，請重新拍攝。');
    return worker;
  }
  async function recognize(canvases, progress = () => {}) {
    const target = getWorker();
    const images = canvases.map(canvas => {
      const {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      return {data, width: canvas.width, height: canvas.height};
    });
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => dispose('下載模型或辨識逾時，請確認網路後重試。'), 300000);
      pending.set(id, {resolve, reject, progress, timer});
      try { target.postMessage({id, images}, images.map(image => image.data.buffer)); }
      catch (error) { clearTimeout(timer); pending.delete(id); reject(error); }
    });
  }
  window.HandwritingOCR = {recognize, dispose};
})();
