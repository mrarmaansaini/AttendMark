import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export type CameraMirrorMode = 'self' | 'all' | 'none';
export type CameraQualityPreset = 'fhd' | 'hd' | 'sd';

export type CameraBackgroundId =
  | 'none'
  | 'translucent'
  | 'blur'
  | 'classroom'
  | 'chalkboard'
  | 'studio'
  | 'library'
  | 'nature';

export interface CameraBackgroundPreset {
  id: CameraBackgroundId;
  label: string;
  description: string;
  swatchClass: string;
  isTranslucent?: boolean;
}

export const CAMERA_BACKGROUND_PRESETS: CameraBackgroundPreset[] = [
  {
    id: 'none',
    label: 'Original',
    description: 'Natural HD camera feed',
    swatchClass: 'bg-slate-800 border-slate-600'
  },
  {
    id: 'translucent',
    label: 'Translucent',
    description: 'Translucent frosted glass strictly behind you',
    swatchClass:
      'bg-gradient-to-br from-white/35 via-indigo-300/25 to-slate-200/20 backdrop-blur-md border-white/40',
    isTranslucent: true
  },
  {
    id: 'blur',
    label: 'Soft Blur',
    description: 'Sharp person with blurred room behind',
    swatchClass: 'bg-gradient-to-br from-slate-600 via-slate-700 to-slate-800 border-slate-500'
  },
  {
    id: 'classroom',
    label: 'Classroom',
    description: 'Bright lecture room backdrop behind you',
    swatchClass: 'bg-gradient-to-br from-sky-500 via-indigo-600 to-slate-800 border-sky-400'
  },
  {
    id: 'chalkboard',
    label: 'Chalkboard',
    description: 'Dark green academic board behind you',
    swatchClass: 'bg-gradient-to-br from-emerald-800 via-emerald-950 to-slate-900 border-emerald-500'
  },
  {
    id: 'studio',
    label: 'Indigo Studio',
    description: 'Soft studio spotlight glow behind you',
    swatchClass: 'bg-gradient-to-br from-indigo-600 via-violet-700 to-slate-950 border-indigo-400'
  },
  {
    id: 'library',
    label: 'Warm Study',
    description: 'Warm amber study ambiance behind you',
    swatchClass: 'bg-gradient-to-br from-amber-700 via-stone-800 to-stone-950 border-amber-500'
  },
  {
    id: 'nature',
    label: 'Daylight Sky',
    description: 'Soft outdoor sky & greenery behind you',
    swatchClass: 'bg-gradient-to-br from-teal-500 via-emerald-600 to-sky-700 border-teal-300'
  }
];

export interface CameraEffectController {
  stream: MediaStream;
  update: (opts: { backgroundId: CameraBackgroundId; mirrorOutgoing: boolean }) => void;
  dispose: () => void;
}

const MEDIAPIPE_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm';
const SELFIE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

let segmenterSingleton: ImageSegmenter | null = null;
let segmenterPromise: Promise<ImageSegmenter | null> | null = null;
let segmenterPersonIdx = 0;
let segmenterInvertMask = false;

export function warmupPersonSegmenter(): Promise<ImageSegmenter | null> {
  if (segmenterSingleton) return Promise.resolve(segmenterSingleton);
  if (segmenterPromise) return segmenterPromise;

  segmenterPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);
      let seg: ImageSegmenter;
      try {
        seg = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MODEL_URL,
            delegate: 'GPU'
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true
        });
      } catch {
        seg = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MODEL_URL,
            delegate: 'CPU'
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true
        });
      }

      const labels = seg.getLabels() || [];
      if (labels.length >= 2) {
        const fgIdx = labels.findIndex((l: string) => l.toLowerCase() !== 'background');
        segmenterPersonIdx = fgIdx >= 0 ? fgIdx : 1;
        segmenterInvertMask = false;
      } else if (labels.length === 1 && labels[0]?.toLowerCase() === 'background') {
        segmenterPersonIdx = 0;
        segmenterInvertMask = true;
      } else {
        segmenterPersonIdx = 0;
        segmenterInvertMask = false;
      }

      segmenterSingleton = seg;
      return seg;
    } catch {
      segmenterPromise = null;
      return null;
    }
  })();

  return segmenterPromise;
}

function drawCameraCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  w: number,
  h: number,
  flipX: boolean
) {
  const vw = video.videoWidth || w;
  const vh = video.videoHeight || h;
  const scale = Math.max(w / vw, h / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const dx = (w - drawW) / 2;
  const dy = (h - drawH) / 2;

  ctx.save();
  if (flipX) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, dx, dy, drawW, drawH);
  ctx.restore();
}

function drawVirtualSceneBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  bgId: CameraBackgroundId,
  video: HTMLVideoElement,
  flipX: boolean,
  blurCanvas: HTMLCanvasElement,
  blurCtx: CanvasRenderingContext2D
) {
  if (bgId === 'blur') {
    const bw = blurCanvas.width;
    const bh = blurCanvas.height;
    blurCtx.clearRect(0, 0, bw, bh);
    blurCtx.save();
    blurCtx.filter = 'blur(6px)';
    drawCameraCover(blurCtx, video, bw, bh, flipX);
    blurCtx.restore();

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(blurCanvas, -w * 0.03, -h * 0.03, w * 1.06, h * 1.06);
    ctx.restore();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (bgId === 'translucent') {
    // Translucent frosted glass layer strictly behind the person:
    // heavily diffused ambient light from the room + frosted translucent glass sheen
    const bw = blurCanvas.width;
    const bh = blurCanvas.height;
    blurCtx.clearRect(0, 0, bw, bh);
    blurCtx.save();
    blurCtx.filter = 'blur(9px) saturate(1.15) brightness(1.06)';
    drawCameraCover(blurCtx, video, bw, bh, flipX);
    blurCtx.restore();

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalAlpha = 0.36;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(blurCanvas, -w * 0.04, -h * 0.04, w * 1.08, h * 1.08);
    ctx.restore();

    const glassGrad = ctx.createLinearGradient(0, 0, w, h);
    glassGrad.addColorStop(0, 'rgba(226, 232, 240, 0.24)');
    glassGrad.addColorStop(0.5, 'rgba(148, 163, 184, 0.16)');
    glassGrad.addColorStop(1, 'rgba(99, 102, 241, 0.24)');
    ctx.fillStyle = glassGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle frosted specular reflection diagonal
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.11)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w * 0.45, 0);
    ctx.lineTo(w * 0.2, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  if (bgId === 'classroom') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#e0f2fe');
    grad.addColorStop(0.65, '#eef2ff');
    grad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const glow = ctx.createRadialGradient(w * 0.18, h * 0.2, 10, w * 0.18, h * 0.2, w * 0.45);
    glow.addColorStop(0, 'rgba(255,255,255,0.75)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(w * 0.12, h * 0.12, w * 0.76, h * 0.48);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = Math.max(4, w * 0.006);
    ctx.strokeRect(w * 0.12, h * 0.12, w * 0.76, h * 0.48);
    return;
  }

  if (bgId === 'chalkboard') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#064e3b');
    grad.addColorStop(0.5, '#022c22');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    const step = Math.max(32, Math.round(w / 24));
    for (let x = step; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = step; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(180, 120, 60, 0.45)';
    ctx.lineWidth = Math.max(8, w * 0.01);
    ctx.strokeRect(5, 5, w - 10, h - 10);
    return;
  }

  if (bgId === 'studio') {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(0.55, '#312e81');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const spot = ctx.createRadialGradient(w * 0.5, h * 0.35, 10, w * 0.5, h * 0.4, w * 0.55);
    spot.addColorStop(0, 'rgba(129, 140, 248, 0.45)');
    spot.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (bgId === 'library') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#292524');
    grad.addColorStop(1, '#1c1917');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(120, 53, 15, 0.45)';
    for (let row = 0; row < 4; row++) {
      const y = h * (0.18 + row * 0.2);
      ctx.fillRect(0, y, w, Math.max(6, h * 0.014));
    }
    const lamp = ctx.createRadialGradient(w * 0.82, h * 0.25, 10, w * 0.82, h * 0.25, w * 0.45);
    lamp.addColorStop(0, 'rgba(251, 191, 36, 0.32)');
    lamp.addColorStop(1, 'rgba(28, 25, 23, 0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0284c7');
  sky.addColorStop(0.58, '#38bdf8');
  sky.addColorStop(1, '#0f766e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = 'rgba(20, 83, 45, 0.55)';
  ctx.beginPath();
  ctx.moveTo(0, h * 0.72);
  ctx.quadraticCurveTo(w * 0.35, h * 0.58, w * 0.7, h * 0.74);
  ctx.quadraticCurveTo(w * 0.88, h * 0.8, w, h * 0.68);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function createCameraEffectProcessor(
  rawStream: MediaStream,
  initialOpts: { backgroundId: CameraBackgroundId; mirrorOutgoing: boolean }
): CameraEffectController {
  const rawTrack = rawStream.getVideoTracks()[0];
  const trackSettings = rawTrack?.getSettings();
  const srcW = trackSettings?.width || 1280;
  const srcH = trackSettings?.height || 720;
  const aspect = srcW > 0 && srcH > 0 ? srcW / srcH : 16 / 9;

  // Keep crisp HD output (up to 1280x720) while matching aspect ratio
  const WIDTH = Math.min(1280, Math.max(640, srcW));
  const HEIGHT = Math.round(WIDTH / aspect);

  let backgroundId = initialOpts.backgroundId;
  let mirrorOutgoing = initialOpts.mirrorOutgoing;
  let disposed = false;
  let rafId = 0;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = WIDTH;
  outCanvas.height = HEIGHT;
  const outCtx = outCanvas.getContext('2d');

  const fgCanvas = document.createElement('canvas');
  fgCanvas.width = WIDTH;
  fgCanvas.height = HEIGHT;
  const fgCtx = fgCanvas.getContext('2d');

  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = 160;
  blurCanvas.height = Math.max(90, Math.round(160 / aspect));
  const blurCtx = blurCanvas.getContext('2d');

  // Compact segmentation input/mask buffers (256px wide matches SelfieSegmenter speed)
  const SEG_W = 256;
  const SEG_H = Math.max(144, Math.round(SEG_W / aspect));
  const segInCanvas = document.createElement('canvas');
  segInCanvas.width = SEG_W;
  segInCanvas.height = SEG_H;
  const segInCtx = segInCanvas.getContext('2d');

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = SEG_W;
  maskCanvas.height = SEG_H;
  const maskCtx = maskCanvas.getContext('2d');

  if (!outCtx || !fgCtx || !blurCtx || !segInCtx || !maskCtx || typeof outCanvas.captureStream !== 'function') {
    return {
      stream: rawStream,
      update: () => {},
      dispose: () => {}
    };
  }

  // Warm up MediaPipe person segmenter in background
  if (backgroundId !== 'none') {
    void warmupPersonSegmenter();
  }

  const hiddenVideo = document.createElement('video');
  hiddenVideo.muted = true;
  hiddenVideo.playsInline = true;
  hiddenVideo.autoplay = true;
  hiddenVideo.srcObject = rawStream;
  void hiddenVideo.play().catch(() => {});

  const capturedStream = outCanvas.captureStream(30);
  const compositeStream = new MediaStream();
  capturedStream.getVideoTracks().forEach((t) => {
    t.contentHint = 'motion';
    compositeStream.addTrack(t);
  });
  rawStream.getAudioTracks().forEach((t) => compositeStream.addTrack(t));

  let lastDrawTime = 0;
  let lastSegTimestamp = 0;
  let smoothedMask: Float32Array | null = null;
  let maskImgData: ImageData | null = null;
  const FRAME_INTERVAL_MS = 1000 / 30;

  const renderLoop = (now: number) => {
    if (disposed) return;
    rafId = requestAnimationFrame(renderLoop);

    if (now - lastDrawTime < FRAME_INTERVAL_MS) return;
    lastDrawTime = now;

    if (hiddenVideo.readyState < 2 || hiddenVideo.videoWidth === 0) return;

    if (backgroundId === 'none') {
      outCtx.clearRect(0, 0, WIDTH, HEIGHT);
      drawCameraCover(outCtx, hiddenVideo, WIDTH, HEIGHT, mirrorOutgoing);
      return;
    }

    // 1. Draw chosen virtual or translucent background behind the person
    drawVirtualSceneBackground(
      outCtx,
      WIDTH,
      HEIGHT,
      backgroundId,
      hiddenVideo,
      mirrorOutgoing,
      blurCanvas,
      blurCtx
    );

    // 2. Render full-HD foreground video frame
    fgCtx.clearRect(0, 0, WIDTH, HEIGHT);
    fgCtx.globalCompositeOperation = 'source-over';
    drawCameraCover(fgCtx, hiddenVideo, WIDTH, HEIGHT, mirrorOutgoing);

    // 3. Apply pixel-accurate MediaPipe person segmentation mask (fallback to soft matte while loading)
    let usedPersonMask = false;
    const segmenter = segmenterSingleton;
    if (segmenter) {
      segInCtx.clearRect(0, 0, SEG_W, SEG_H);
      drawCameraCover(segInCtx, hiddenVideo, SEG_W, SEG_H, mirrorOutgoing);

      const segTs = Math.max(lastSegTimestamp + 1, Math.round(now));
      lastSegTimestamp = segTs;
      let segResult = null;
      try {
        segResult = segmenter.segmentForVideo(segInCanvas, segTs);
        const masks = segResult.confidenceMasks;
        if (masks && masks.length > 0) {
          const targetMask = masks[Math.min(segmenterPersonIdx, masks.length - 1)];
          const mw = targetMask.width;
          const mh = targetMask.height;
          const floatMask = targetMask.getAsFloat32Array();

          if (maskCanvas.width !== mw || maskCanvas.height !== mh) {
            maskCanvas.width = mw;
            maskCanvas.height = mh;
            maskImgData = maskCtx.createImageData(mw, mh);
            smoothedMask = new Float32Array(mw * mh);
          } else if (!maskImgData || !smoothedMask || smoothedMask.length !== floatMask.length) {
            maskImgData = maskCtx.createImageData(mw, mh);
            smoothedMask = new Float32Array(floatMask.length);
          }

          const pixels = maskImgData.data;
          const len = floatMask.length;
          for (let i = 0; i < len; i++) {
            const rawVal = segmenterInvertMask ? 1 - floatMask[i] : floatMask[i];
            // Temporal smoothing reduces shimmer around hair/shoulders without lag
            const prev = smoothedMask[i];
            const blended = prev === 0 ? rawVal : prev * 0.28 + rawVal * 0.72;
            smoothedMask[i] = blended;
            const alpha = Math.round(smoothstep(0.28, 0.72, blended) * 255);
            const px = i * 4;
            pixels[px] = 255;
            pixels[px + 1] = 255;
            pixels[px + 2] = 255;
            pixels[px + 3] = alpha;
          }
          maskCtx.putImageData(maskImgData, 0, 0);

          fgCtx.save();
          fgCtx.globalCompositeOperation = 'destination-in';
          fgCtx.imageSmoothingEnabled = true;
          fgCtx.imageSmoothingQuality = 'high';
          fgCtx.filter = 'blur(2px)';
          fgCtx.drawImage(maskCanvas, 0, 0, WIDTH, HEIGHT);
          fgCtx.restore();
          usedPersonMask = true;
        }
      } catch {
        // Ignore single-frame segmentation error and fall back seamlessly
      } finally {
        segResult?.close();
      }
    }

    if (!usedPersonMask) {
      fgCtx.save();
      fgCtx.globalCompositeOperation = 'destination-in';
      fgCtx.translate(WIDTH * 0.5, HEIGHT * 0.54);
      fgCtx.scale(0.84, 1.08);
      const maskGrad = fgCtx.createRadialGradient(0, 0, WIDTH * 0.14, 0, 0, WIDTH * 0.44);
      maskGrad.addColorStop(0, 'rgba(0,0,0,1)');
      maskGrad.addColorStop(0.55, 'rgba(0,0,0,0.96)');
      maskGrad.addColorStop(0.84, 'rgba(0,0,0,0.38)');
      maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
      fgCtx.fillStyle = maskGrad;
      fgCtx.fillRect(-WIDTH, -HEIGHT, WIDTH * 2, HEIGHT * 2);
      fgCtx.restore();
    }

    // 4. Composite crisp person foreground strictly on top of background
    outCtx.drawImage(fgCanvas, 0, 0);
  };

  rafId = requestAnimationFrame(renderLoop);

  return {
    stream: compositeStream,
    update: (next) => {
      backgroundId = next.backgroundId;
      mirrorOutgoing = next.mirrorOutgoing;
      if (backgroundId !== 'none') {
        void warmupPersonSegmenter();
      }
    },
    dispose: () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      hiddenVideo.pause();
      hiddenVideo.srcObject = null;
      capturedStream.getVideoTracks().forEach((t) => t.stop());
    }
  };
}
