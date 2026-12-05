export type CameraMirrorMode = 'self' | 'all' | 'none';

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
    description: 'Natural camera feed',
    swatchClass: 'bg-slate-800 border-slate-600'
  },
  {
    id: 'translucent',
    label: 'Translucent',
    description: 'Frosted translucent glass camera background',
    swatchClass: 'bg-gradient-to-br from-white/35 via-indigo-300/25 to-slate-200/20 backdrop-blur-md border-white/40',
    isTranslucent: true
  },
  {
    id: 'blur',
    label: 'Soft Blur',
    description: 'Portrait focus with blurred room',
    swatchClass: 'bg-gradient-to-br from-slate-600 via-slate-700 to-slate-800 border-slate-500'
  },
  {
    id: 'classroom',
    label: 'Classroom',
    description: 'Bright lecture room backdrop',
    swatchClass: 'bg-gradient-to-br from-sky-500 via-indigo-600 to-slate-800 border-sky-400'
  },
  {
    id: 'chalkboard',
    label: 'Chalkboard',
    description: 'Dark green academic board',
    swatchClass: 'bg-gradient-to-br from-emerald-800 via-emerald-950 to-slate-900 border-emerald-500'
  },
  {
    id: 'studio',
    label: 'Indigo Studio',
    description: 'Soft studio spotlight glow',
    swatchClass: 'bg-gradient-to-br from-indigo-600 via-violet-700 to-slate-950 border-indigo-400'
  },
  {
    id: 'library',
    label: 'Warm Study',
    description: 'Warm amber study ambiance',
    swatchClass: 'bg-gradient-to-br from-amber-700 via-stone-800 to-stone-950 border-amber-500'
  },
  {
    id: 'nature',
    label: 'Daylight Sky',
    description: 'Soft outdoor sky & greenery',
    swatchClass: 'bg-gradient-to-br from-teal-500 via-emerald-600 to-sky-700 border-teal-300'
  }
];

export interface CameraEffectController {
  stream: MediaStream;
  update: (opts: { backgroundId: CameraBackgroundId; mirrorOutgoing: boolean }) => void;
  dispose: () => void;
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
  flipX: boolean
) {
  if (bgId === 'blur') {
    ctx.save();
    ctx.filter = 'blur(16px)';
    ctx.translate(-w * 0.03, -h * 0.03);
    ctx.scale(1.06, 1.06);
    drawCameraCover(ctx, video, w, h, flipX);
    ctx.restore();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (bgId === 'translucent') {
    // Semi-transparent frosted glass aesthetic over heavily diffused ambient camera glow
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.filter = 'blur(22px) saturate(1.2) brightness(1.05)';
    drawCameraCover(ctx, video, w, h, flipX);
    ctx.restore();

    const glassGrad = ctx.createLinearGradient(0, 0, w, h);
    glassGrad.addColorStop(0, 'rgba(224, 231, 255, 0.28)');
    glassGrad.addColorStop(0.5, 'rgba(148, 163, 184, 0.22)');
    glassGrad.addColorStop(1, 'rgba(99, 102, 241, 0.26)');
    ctx.fillStyle = glassGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle frosted light band
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w * 0.48, 0);
    ctx.lineTo(w * 0.22, h);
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

    // Sunlit window glow
    const glow = ctx.createRadialGradient(w * 0.18, h * 0.2, 10, w * 0.18, h * 0.2, w * 0.45);
    glow.addColorStop(0, 'rgba(255,255,255,0.75)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Classroom board silhouette
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(w * 0.12, h * 0.12, w * 0.76, h * 0.48);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 6;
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

    // Subtle chalk grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 32; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 32; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(180, 120, 60, 0.45)';
    ctx.lineWidth = 10;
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

    // Warm bookshelf rows
    ctx.fillStyle = 'rgba(120, 53, 15, 0.45)';
    for (let row = 0; row < 4; row++) {
      const y = h * (0.18 + row * 0.2);
      ctx.fillRect(0, y, w, 8);
    }
    const lamp = ctx.createRadialGradient(w * 0.82, h * 0.25, 10, w * 0.82, h * 0.25, w * 0.45);
    lamp.addColorStop(0, 'rgba(251, 191, 36, 0.32)');
    lamp.addColorStop(1, 'rgba(28, 25, 23, 0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  // nature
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

export function createCameraEffectProcessor(
  rawStream: MediaStream,
  initialOpts: { backgroundId: CameraBackgroundId; mirrorOutgoing: boolean }
): CameraEffectController {
  const WIDTH = 640;
  const HEIGHT = 480;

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

  if (!outCtx || !fgCtx || typeof outCanvas.captureStream !== 'function') {
    return {
      stream: rawStream,
      update: () => {},
      dispose: () => {}
    };
  }

  const hiddenVideo = document.createElement('video');
  hiddenVideo.muted = true;
  hiddenVideo.playsInline = true;
  hiddenVideo.autoplay = true;
  hiddenVideo.srcObject = rawStream;
  void hiddenVideo.play().catch(() => {});

  const capturedStream = outCanvas.captureStream(24);
  const compositeStream = new MediaStream();
  capturedStream.getVideoTracks().forEach((t) => compositeStream.addTrack(t));
  rawStream.getAudioTracks().forEach((t) => compositeStream.addTrack(t));

  let lastDrawTime = 0;
  const FRAME_INTERVAL_MS = 1000 / 24;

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

    // 1. Draw chosen camera background (only inside camera canvas)
    drawVirtualSceneBackground(outCtx, WIDTH, HEIGHT, backgroundId, hiddenVideo, mirrorOutgoing);

    // 2. Render foreground speaker into offscreen canvas with soft feathered portrait mask
    fgCtx.clearRect(0, 0, WIDTH, HEIGHT);
    fgCtx.globalCompositeOperation = 'source-over';
    drawCameraCover(fgCtx, hiddenVideo, WIDTH, HEIGHT, mirrorOutgoing);

    fgCtx.save();
    fgCtx.globalCompositeOperation = 'destination-in';
    fgCtx.translate(WIDTH * 0.5, HEIGHT * 0.52);
    fgCtx.scale(0.88, 1.05);
    const maskGrad = fgCtx.createRadialGradient(0, 0, WIDTH * 0.14, 0, 0, WIDTH * 0.46);
    maskGrad.addColorStop(0, 'rgba(0,0,0,1)');
    maskGrad.addColorStop(0.55, 'rgba(0,0,0,0.96)');
    maskGrad.addColorStop(0.82, backgroundId === 'translucent' ? 'rgba(0,0,0,0.52)' : 'rgba(0,0,0,0.32)');
    maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
    fgCtx.fillStyle = maskGrad;
    fgCtx.fillRect(-WIDTH, -HEIGHT, WIDTH * 2, HEIGHT * 2);
    fgCtx.restore();

    // 3. Composite portrait onto background
    outCtx.drawImage(fgCanvas, 0, 0);
  };

  rafId = requestAnimationFrame(renderLoop);

  return {
    stream: compositeStream,
    update: (next) => {
      backgroundId = next.backgroundId;
      mirrorOutgoing = next.mirrorOutgoing;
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
