import * as ort from 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs';

// PP-OCRv5 支援手寫文字；固定模型版本，字典取自同版 inference.yml。
const MODEL_URL = 'https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx';
ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
let modelPromise = null;

async function modelBytes() {
  let cache;
  try {
    cache = await self.caches?.open('parking-handwriting-ppocr-v5');
    const saved = await cache?.match(MODEL_URL);
    if (saved) return saved.arrayBuffer();
  } catch { /* 無快取權限時，仍可直接下載模型。 */ }
  const response = await fetch(MODEL_URL);
  if (!response.ok) throw new Error('模型下載失敗（HTTP ' + response.status + '）');
  try { await cache?.put(MODEL_URL, response.clone()); } catch { /* 快取空間不足不影響本次辨識。 */ }
  return response.arrayBuffer();
}

async function getModel(id) {
  if (!modelPromise) {
    self.postMessage({id, type:'progress', message:'正在載入手寫模型（首次下載約 17 MB），請稍候…'});
    modelPromise = (async () => {
      const response = await fetch('/handwriting-labels.json');
      if (!response.ok) throw new Error('辨識字典載入失敗，請重新啟動 python web.py');
      const labels = await response.json();
      const session = await ort.InferenceSession.create(await modelBytes(), {executionProviders:['wasm']});
      return {session, labels};
    })().catch(error => { modelPromise = null; throw error; });
  }
  return modelPromise;
}

function prepareInput(image) {
  if (!image.width || !image.height || image.data.length !== image.width * image.height * 4) throw new Error('拍攝影像格式不正確');
  const height = 48;
  const resizedWidth = Math.min(2048, Math.max(1, Math.ceil(height * image.width / image.height)));
  const width = Math.max(320, resizedWidth), plane = width * height;
  const values = new Float32Array(3 * plane);
  // 等比例縮放、雙線性取樣；BGR、CHW 與 [-1,1] 正規化依模型設定。
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, (y + .5) * image.height / height - .5);
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, image.height - 1), dy = sy - y0;
    for (let x = 0; x < resizedWidth; x++) {
      const sx = Math.max(0, (x + .5) * image.width / resizedWidth - .5);
      const x0 = Math.floor(sx), x1 = Math.min(x0 + 1, image.width - 1), dx = sx - x0;
      for (let c = 0; c < 3; c++) {
        const channel = 2 - c;
        const a = image.data[(y0 * image.width + x0) * 4 + channel];
        const b = image.data[(y0 * image.width + x1) * 4 + channel];
        const d = image.data[(y1 * image.width + x0) * 4 + channel];
        const e = image.data[(y1 * image.width + x1) * 4 + channel];
        const pixel = (a * (1 - dx) + b * dx) * (1 - dy) + (d * (1 - dx) + e * dx) * dy;
        values[c * plane + y * width + x] = pixel / 127.5 - 1;
      }
    }
  }
  return new ort.Tensor('float32', values, [1, 3, height, width]);
}

function decode(output, labels) {
  const [batch, steps, classes] = output.dims;
  if (batch !== 1 || classes !== labels.length) throw new Error('模型與辨識字典版本不一致');
  let text = '', previous = -1;
  // CTC 合併連續相同字元，空白標籤分隔的重複字（如 88）仍保留。
  for (let t = 0; t < steps; t++) {
    let best = 0;
    for (let c = 1; c < classes; c++) if (output.data[t * classes + c] > output.data[t * classes + best]) best = c;
    if (best !== 0 && best !== previous) text += labels[best];
    previous = best;
  }
  return text;
}

self.onmessage = async ({data: {id, images}}) => {
  try {
    const {session, labels} = await getModel(id);
    const results = [];
    for (let i = 0; i < images.length; i++) {
      self.postMessage({id, type:'progress', message:`正在辨識手寫文字（${i + 1}/${images.length}）…`});
      const outputs = await session.run({[session.inputNames[0]]: prepareInput(images[i])});
      results.push({text:decode(outputs[session.outputNames[0]], labels)});
    }
    self.postMessage({id, type:'result', results});
  } catch (error) {
    self.postMessage({id, type:'error', message:'手寫模型載入或辨識失敗：' + error.message});
  }
};
