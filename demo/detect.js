// MediaPipe Face Landmarker ustidagi yupqa qatlam.
// Vazifasi: yuz bormi, qayoqqa qarayapti, jilmayayaptimi — shuni aytish.

import { FaceLandmarker, FilesetResolver } from './vendor/vision_bundle.mjs';

const WASM_JS   = './vendor/wasm/vision_wasm_internal.js';
const WASM_BIN  = './vendor/wasm/vision_wasm_internal.wasm';
const MODEL_URL = './models/face_landmarker.task';

// Chegaralar (daraja / 0..1). Kerak bo'lsa shu yerdan sozlanadi.
export const THRESHOLDS = {
  yaw: 16,          // chapga/o'ngga burilish
  pitch: 12,        // yuqoriga/pastga
  center: 10,       // "kameraga qarang" uchun ruxsat etilgan og'ish
  smile: 0.42,      // blendshape qiymati
  holdMs: 450,      // shartni shuncha vaqt ushlab turish kerak
  steadyDeg: 5,     // kalibrlashda "qimirlamayapti" chegarasi
  steadyMs: 900,    // shuncha vaqt barqaror tursa, nol nuqta olinadi
};

// Nol nuqta: foydalanuvchi to'g'ri qaragandagi burchaklar.
// Kamera yuzdan past/baland turgani va odamlarning anatomiyasi har xilligi uchun kerak.
let baseline = { yaw: 0, pitch: 0 };
export function setBaseline(r) { baseline = { yaw: r.yaw, pitch: r.pitch }; }
export function getBaseline() { return { ...baseline }; }

let landmarker = null;
const history = [];   // oxirgi o'qishlar — "qimirlamang" uchun

/** Oxirgi ms davomida bosh qanchalik qimirlamagan. */
function isSteady(ms, deg) {
  const now = performance.now();
  const win = history.filter((h) => now - h.t <= ms);
  if (win.length < 6 || now - win[0].t < ms * 0.8) return false;
  const ys = win.map((h) => h.yaw), ps = win.map((h) => h.pitch);
  return Math.max(Math.max(...ys) - Math.min(...ys), Math.max(...ps) - Math.min(...ps)) < deg;
}

/** Faylni progress bilan yuklaydi — brauzer keshiga tushadi, keyin qayta yuklanmaydi. */
async function prefetch(url, onChunk) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body?.getReader();
  if (!reader) { await res.arrayBuffer(); onChunk(total, total); return; }
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.length;
    onChunk(loaded, total);
  }
}

/** Model va WASM ni yuklaydi. onProgress(0..1) haqiqiy yuklab olish ulushini beradi. */
export async function loadDetector(onProgress = () => {}) {
  if (landmarker) return landmarker;

  const files = [
    { url: WASM_BIN,  weight: 15_000_000 },
    { url: MODEL_URL, weight: 3_760_000 },
  ];
  const totalWeight = files.reduce((a, f) => a + f.weight, 0);
  const got = new Map();

  await Promise.all(files.map((f) =>
    prefetch(f.url, (loaded, total) => {
      got.set(f.url, Math.min(loaded, total || f.weight));
      let sum = 0;
      for (const v of got.values()) sum += v;
      onProgress(Math.min(0.97, sum / totalWeight));
    })
  ));

  const fileset = await FilesetResolver.forVisionTasks('./vendor/wasm');
  landmarker = await FaceLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
  });
  onProgress(1);
  return landmarker;
}

/** 4x4 matritsadan bosh burchaklarini oladi (daraja). */
function anglesFromMatrix(m) {
  // ustun bo'yicha: R[row][col] = m[col * 4 + row]
  const r00 = m[0], r10 = m[1], r20 = m[2];
  const r21 = m[6], r22 = m[10];
  const deg = (x) => (x * 180) / Math.PI;
  return {
    pitch: deg(Math.atan2(r21, r22)),   // + yuqoriga
    yaw:   deg(Math.asin(-Math.max(-1, Math.min(1, r20)))), // + o'ngga
    roll:  deg(Math.atan2(r10, r00)),
  };
}

function blend(shapes, name) {
  const c = shapes?.categories?.find((x) => x.categoryName === name);
  return c ? c.score : 0;
}

/** Bitta kadrni o'qiydi. Natija: {face, yaw, pitch, smile} */
export function readFrame(video, timestampMs) {
  if (!landmarker) return { face: false };
  const res = landmarker.detectForVideo(video, timestampMs);
  const matrix = res.facialTransformationMatrixes?.[0]?.data;
  if (!matrix) return { face: false };

  const { yaw, pitch } = anglesFromMatrix(matrix);
  const shapes = res.faceBlendshapes?.[0];
  const smile = Math.max(blend(shapes, 'mouthSmileLeft'), blend(shapes, 'mouthSmileRight'));

  history.push({ t: performance.now(), yaw, pitch });
  while (history.length && performance.now() - history[0].t > 2000) history.shift();

  return { face: true, yaw, pitch, smile };
}

/** Harakat bajarildimi? Kamera ko'zgu bo'lgani uchun chap/o'ng almashtiriladi. */
export function matches(key, r) {
  if (!r.face) return false;
  const T = THRESHOLDS;
  const yaw = r.yaw - baseline.yaw;      // nol nuqtaga nisbatan
  const pitch = r.pitch - baseline.pitch;
  const left  = yaw >  T.yaw;            // foydalanuvchi o'z chapiga qaraganda yaw musbat
  const right = yaw < -T.yaw;
  const up    = pitch >  T.pitch;
  const down  = pitch < -T.pitch;

  switch (key) {
    case 'camera':
    case 'keepFace':
      return Math.abs(yaw) < T.center && Math.abs(pitch) < T.center;
    case 'hold':
      return Math.abs(yaw) < T.center && Math.abs(pitch) < T.center && isSteady(700, 3.5);
    case 'smile':     return r.smile > T.smile;
    case 'left':      return left;
    case 'right':     return right;
    case 'up':        return up;
    case 'down':      return down;
    case 'upLeft':    return up && left;
    case 'upRight':   return up && right;
    case 'downLeft':  return down && left;
    case 'downRight': return down && right;
    default:          return false;
  }
}
