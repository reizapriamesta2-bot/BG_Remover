import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ImagePlus, Loader2, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { toAssetUrl } from '../../lib/tauri-api';
import { useEditorStore } from '../../store/useEditorStore';
import type { CropRect } from '../../types/editor';
import { BeforeAfterSlider } from './BeforeAfterSlider';
import { BrushTool } from './BrushTool';

const MAX_PROXY_DIMENSION = 2048;

export interface EditorCanvasHandle {
  getMaskPngBytes: () => Promise<number[] | null>;
}

interface EditorCanvasProps {
  onOpenImage: () => void;
}

function loadCorsImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number
) {
  const scale = Math.max(targetW / img.width, targetH / img.height);
  const sw = targetW / scale;
  const sh = targetH / scale;
  const sx = (img.width - sw) / 2;
  const sy = (img.height - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
}

export const EditorCanvas = React.forwardRef<EditorCanvasHandle, EditorCanvasProps>(
  ({ onOpenImage }, ref) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);

    // Offscreen working buffers (capped to MAX_PROXY_DIMENSION for 60 FPS brush touch-up)
    const srcCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const originalMaskRef = useRef<ImageData | null>(null);
    const fgBufferRef = useRef<HTMLCanvasElement | null>(null);
    const bgImgRef = useRef<HTMLImageElement | null>(null);
    const checkerPatternRef = useRef<CanvasPattern | null>(null);

    const [workSize, setWorkSize] = useState<{ w: number; h: number; isProxy: boolean }>({
      w: 0,
      h: 0,
      isProxy: false,
    });
    const [splitPos, setSplitPos] = useState(50);
    const [spaceDown, setSpaceDown] = useState(false);
    const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);

    // Pointer interaction refs
    const drawingRef = useRef(false);
    const lastBrushPtRef = useRef<{ x: number; y: number } | null>(null);
    const panningRef = useRef(false);
    const panStartRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
    const cropDragRef = useRef<{ x: number; y: number } | null>(null);

    const theme = useEditorStore((s) => s.theme);
    const activeJob = useEditorStore((s) => s.activeJob);
    const settings = useEditorStore((s) => s.settings);
    const activeTool = useEditorStore((s) => s.activeTool);
    const brushSize = useEditorStore((s) => s.brushSize);
    const brushHardness = useEditorStore((s) => s.brushHardness);
    const wandTolerance = useEditorStore((s) => s.wandTolerance);
    const wandContiguous = useEditorStore((s) => s.wandContiguous);
    const wandTrimPx = useEditorStore((s) => s.wandTrimPx);
    const showSplitView = useEditorStore((s) => s.showSplitView);
    const showMaskOverlay = useEditorStore((s) => s.showMaskOverlay);
    const zoom = useEditorStore((s) => s.zoom);
    const pan = useEditorStore((s) => s.pan);
    const resetViewCounter = useEditorStore((s) => s.resetViewCounter);
    const maskHistory = useEditorStore((s) => s.maskHistory);
    const historyIndex = useEditorStore((s) => s.historyIndex);
    const maskRestoreVersion = useEditorStore((s) => s.maskRestoreVersion);
    const maskResetVersion = useEditorStore((s) => s.maskResetVersion);

    const setZoom = useEditorStore((s) => s.setZoom);
    const setPan = useEditorStore((s) => s.setPan);
    const initMaskHistory = useEditorStore((s) => s.initMaskHistory);
    const pushMaskSnapshot = useEditorStore((s) => s.pushMaskSnapshot);
    const updateSettings = useEditorStore((s) => s.updateSettings);
    const pushToast = useEditorStore((s) => s.pushToast);

    // Expose mask PNG bytes for high-resolution export compositing in Rust
    useImperativeHandle(ref, () => ({
      getMaskPngBytes: async () => {
        const maskCanvas = maskCanvasRef.current;
        if (!maskCanvas || !activeJob?.maskTempPath) return null;

        // Convert RGBA mask canvas (alpha channel = mask value) into opaque grayscale PNG bytes
        const w = maskCanvas.width;
        const h = maskCanvas.height;
        const mCtx = maskCanvas.getContext('2d');
        if (!mCtx) return null;
        const mData = mCtx.getImageData(0, 0, w, h);

        const grayCanvas = document.createElement('canvas');
        grayCanvas.width = w;
        grayCanvas.height = h;
        const gCtx = grayCanvas.getContext('2d');
        if (!gCtx) return null;

        const out = gCtx.createImageData(w, h);
        for (let i = 0; i < mData.data.length; i += 4) {
          const a = mData.data[i + 3];
          out.data[i] = a;
          out.data[i + 1] = a;
          out.data[i + 2] = a;
          out.data[i + 3] = 255;
        }
        gCtx.putImageData(out, 0, 0);

        const blob = await new Promise<Blob | null>((resolve) =>
          grayCanvas.toBlob((b) => resolve(b), 'image/png')
        );
        if (!blob) return null;
        const buf = await blob.arrayBuffer();
        return Array.from(new Uint8Array(buf));
      },
    }));

    // Build checkerboard CanvasPattern matching current theme
    const getCheckerPattern = useCallback(
      (ctx: CanvasRenderingContext2D) => {
        const tile = document.createElement('canvas');
        tile.width = 24;
        tile.height = 24;
        const tCtx = tile.getContext('2d');
        if (tCtx) {
          const c1 = theme === 'dark' ? '#1e293b' : '#f1f5f9';
          const c2 = theme === 'dark' ? '#334155' : '#cbd5e1';
          tCtx.fillStyle = c1;
          tCtx.fillRect(0, 0, 24, 24);
          tCtx.fillStyle = c2;
          tCtx.fillRect(0, 0, 12, 12);
          tCtx.fillRect(12, 12, 12, 12);
          checkerPatternRef.current = ctx.createPattern(tile, 'repeat');
        }
        return checkerPatternRef.current;
      },
      [theme]
    );

    const fitToViewport = useCallback(
      (imgW: number, imgH: number) => {
        const container = containerRef.current;
        if (!container || imgW <= 0 || imgH <= 0) return;
        const rect = container.getBoundingClientRect();
        const pad = 64;
        const availW = Math.max(120, rect.width - pad);
        const availH = Math.max(120, rect.height - pad);
        const scale = Math.min(availW / imgW, availH / imgH, 1.5);
        setZoom(Math.max(0.1, scale));
        setPan({ x: 0, y: 0 });
      },
      [setZoom, setPan]
    );

    // Core 60 FPS canvas render routine
    const render = useCallback(() => {
      const display = displayCanvasRef.current;
      const container = containerRef.current;
      const srcCanvas = srcCanvasRef.current;
      if (!display || !container) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = container.getBoundingClientRect();
      const targetW = Math.max(1, Math.floor(rect.width * dpr));
      const targetH = Math.max(1, Math.floor(rect.height * dpr));

      if (display.width !== targetW || display.height !== targetH) {
        display.width = targetW;
        display.height = targetH;
      }

      const ctx = display.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, rect.width, rect.height);

      if (!srcCanvas || workSize.w <= 0 || workSize.h <= 0) return;

      const drawW = workSize.w * zoom;
      const drawH = workSize.h * zoom;
      const drawX = (rect.width - drawW) / 2 + pan.x;
      const drawY = (rect.height - drawH) / 2 + pan.y;

      const maskCanvas = maskCanvasRef.current;
      const hasMask = Boolean(activeJob?.maskTempPath && maskCanvas);

      const drawEditedLayer = () => {
        // Subtle drop shadow around image frame
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = theme === 'dark' ? '#0f172a' : '#e2e8f0';
        ctx.fillRect(drawX, drawY, drawW, drawH);
        ctx.restore();

        // Background layer
        ctx.save();
        ctx.beginPath();
        ctx.rect(drawX, drawY, drawW, drawH);
        ctx.clip();

        if (!hasMask) {
          ctx.drawImage(srcCanvas, drawX, drawY, drawW, drawH);
        } else {
          if (settings.backgroundType === 'transparent') {
            const pattern = getCheckerPattern(ctx);
            if (pattern) {
              ctx.fillStyle = pattern;
              ctx.fillRect(drawX, drawY, drawW, drawH);
            }
          } else if (settings.backgroundType === 'solid') {
            ctx.fillStyle = settings.backgroundColor || '#FFFFFF';
            ctx.fillRect(drawX, drawY, drawW, drawH);
          } else if (settings.backgroundType === 'gradient') {
            const angleRad = ((settings.gradientAngle ?? 135) * Math.PI) / 180;
            const dx = Math.sin(angleRad);
            const dy = -Math.cos(angleRad);
            const cx = drawX + drawW / 2;
            const cy = drawY + drawH / 2;
            const halfLen = (Math.abs(dx) * drawW + Math.abs(dy) * drawH) / 2;
            const grad = ctx.createLinearGradient(
              cx - dx * halfLen,
              cy - dy * halfLen,
              cx + dx * halfLen,
              cy + dy * halfLen
            );
            grad.addColorStop(0, settings.gradientStart || '#6366F1');
            grad.addColorStop(1, settings.gradientEnd || '#EC4899');
            ctx.fillStyle = grad;
            ctx.fillRect(drawX, drawY, drawW, drawH);
          } else if (settings.backgroundType === 'image' && bgImgRef.current) {
            ctx.save();
            ctx.translate(drawX, drawY);
            drawCoverImage(ctx, bgImgRef.current, drawW, drawH);
            ctx.restore();
          } else {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(drawX, drawY, drawW, drawH);
          }

          // Compose masked foreground in offscreen buffer
          let fgBuf = fgBufferRef.current;
          if (!fgBuf) {
            fgBuf = document.createElement('canvas');
            fgBufferRef.current = fgBuf;
          }
          if (fgBuf.width !== workSize.w || fgBuf.height !== workSize.h) {
            fgBuf.width = workSize.w;
            fgBuf.height = workSize.h;
          }
          const fgCtx = fgBuf.getContext('2d');
          if (fgCtx && maskCanvas) {
            fgCtx.clearRect(0, 0, workSize.w, workSize.h);
            fgCtx.globalCompositeOperation = 'source-over';
            fgCtx.filter = 'none';
            fgCtx.drawImage(srcCanvas, 0, 0);

            fgCtx.globalCompositeOperation = 'destination-in';
            fgCtx.filter =
              settings.featherRadius > 0.05 ? `blur(${settings.featherRadius}px)` : 'none';
            fgCtx.drawImage(maskCanvas, 0, 0);
            fgCtx.filter = 'none';
            fgCtx.globalCompositeOperation = 'source-over';

            ctx.drawImage(fgBuf, drawX, drawY, drawW, drawH);

            // Optional red rubylith overlay highlighting erased areas
            if (showMaskOverlay) {
              fgCtx.clearRect(0, 0, workSize.w, workSize.h);
              fgCtx.fillStyle = 'rgba(244, 63, 94, 0.45)';
              fgCtx.fillRect(0, 0, workSize.w, workSize.h);
              fgCtx.globalCompositeOperation = 'destination-out';
              fgCtx.drawImage(maskCanvas, 0, 0);
              fgCtx.globalCompositeOperation = 'source-over';
              ctx.drawImage(fgBuf, drawX, drawY, drawW, drawH);
            }
          }
        }
        ctx.restore();
      };

      if (hasMask && showSplitView) {
        const splitX = (splitPos / 100) * rect.width;

        // Right side: edited result
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, rect.width - splitX, rect.height);
        ctx.clip();
        drawEditedLayer();
        ctx.restore();

        // Left side: original untouched image
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, rect.height);
        ctx.clip();
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.35)';
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(drawX, drawY, drawW, drawH);
        ctx.restore();
        ctx.drawImage(srcCanvas, drawX, drawY, drawW, drawH);
        ctx.restore();
      } else {
        drawEditedLayer();
      }

      // Draw active crop overlay when Crop tool is selected or crop exists
      if (settings.crop && activeJob) {
        const scaleX = drawW / activeJob.originalWidth;
        const scaleY = drawH / activeJob.originalHeight;
        const cx = drawX + settings.crop.x * scaleX;
        const cy = drawY + settings.crop.y * scaleY;
        const cw = settings.crop.width * scaleX;
        const ch = settings.crop.height * scaleY;

        ctx.save();
        // Dim outside crop
        ctx.fillStyle = 'rgba(2, 6, 23, 0.58)';
        ctx.fillRect(drawX, drawY, drawW, cy - drawY);
        ctx.fillRect(drawX, cy + ch, drawW, drawY + drawH - (cy + ch));
        ctx.fillRect(drawX, cy, cx - drawX, ch);
        ctx.fillRect(cx + cw, cy, drawX + drawW - (cx + cw), ch);

        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 2;
        ctx.strokeRect(cx, cy, cw, ch);

        // Rule of thirds lines
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx + cw / 3, cy);
        ctx.lineTo(cx + cw / 3, cy + ch);
        ctx.moveTo(cx + (cw * 2) / 3, cy);
        ctx.lineTo(cx + (cw * 2) / 3, cy + ch);
        ctx.moveTo(cx, cy + ch / 3);
        ctx.lineTo(cx + cw, cy + ch / 3);
        ctx.moveTo(cx, cy + (ch * 2) / 3);
        ctx.lineTo(cx + cw, cy + (ch * 2) / 3);
        ctx.stroke();
        ctx.restore();
      }
    }, [
      activeJob,
      getCheckerPattern,
      pan,
      settings,
      showMaskOverlay,
      showSplitView,
      splitPos,
      theme,
      workSize,
      zoom,
    ]);

    // Load source image when activeJob source changes
    useEffect(() => {
      let cancelled = false;
      if (!activeJob?.sourcePath) {
        srcCanvasRef.current = null;
        maskCanvasRef.current = null;
        originalMaskRef.current = null;
        setWorkSize({ w: 0, h: 0, isProxy: false });
        return;
      }

      loadCorsImage(toAssetUrl(activeJob.sourcePath))
        .then((img) => {
          if (cancelled) return;
          const maxDim = Math.max(img.width, img.height);
          const scale = maxDim > MAX_PROXY_DIMENSION ? MAX_PROXY_DIMENSION / maxDim : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));

          const srcCanvas = document.createElement('canvas');
          srcCanvas.width = w;
          srcCanvas.height = h;
          const sCtx = srcCanvas.getContext('2d');
          if (!sCtx) return;
          sCtx.drawImage(img, 0, 0, w, h);
          srcCanvasRef.current = srcCanvas;
          setWorkSize({ w, h, isProxy: scale < 1 });
          fitToViewport(w, h);
        })
        .catch((err) => {
          if (!cancelled) {
            pushToast('error', `Failed to display image: ${String(err)}`);
          }
        });

      return () => {
        cancelled = true;
      };
    }, [activeJob?.sourcePath, fitToViewport, pushToast]);

    // Load alpha mask PNG into editable maskCanvas when AI inference finishes
    useEffect(() => {
      let cancelled = false;
      if (!activeJob?.maskTempPath || workSize.w <= 0 || workSize.h <= 0) {
        maskCanvasRef.current = null;
        originalMaskRef.current = null;
        return;
      }

      const url = toAssetUrl(activeJob.maskTempPath, activeJob.maskRevision ?? 0);
      loadCorsImage(url)
        .then((maskImg) => {
          if (cancelled) return;
          const w = workSize.w;
          const h = workSize.h;

          const temp = document.createElement('canvas');
          temp.width = w;
          temp.height = h;
          const tCtx = temp.getContext('2d');
          if (!tCtx) return;
          tCtx.drawImage(maskImg, 0, 0, w, h);
          const gray = tCtx.getImageData(0, 0, w, h);

          // Store alpha mask in canvas alpha channel so destination-in & brush composite natively.
          const mCanvas = document.createElement('canvas');
          mCanvas.width = w;
          mCanvas.height = h;
          const mCtx = mCanvas.getContext('2d');
          if (!mCtx) return;

          const alphaData = mCtx.createImageData(w, h);
          for (let i = 0; i < gray.data.length; i += 4) {
            alphaData.data[i] = 255;
            alphaData.data[i + 1] = 255;
            alphaData.data[i + 2] = 255;
            alphaData.data[i + 3] = gray.data[i]; // grayscale red channel -> alpha
          }
          mCtx.putImageData(alphaData, 0, 0);
          maskCanvasRef.current = mCanvas;
          originalMaskRef.current = new ImageData(
            new Uint8ClampedArray(alphaData.data),
            w,
            h
          );
          initMaskHistory(new ImageData(new Uint8ClampedArray(alphaData.data), w, h));
          render();
        })
        .catch((err) => {
          if (!cancelled) {
            pushToast('error', `Failed to load alpha mask: ${String(err)}`);
          }
        });

      return () => {
        cancelled = true;
      };
    }, [
      activeJob?.maskTempPath,
      activeJob?.maskRevision,
      workSize.w,
      workSize.h,
      initMaskHistory,
      pushToast,
      render,
    ]);

    // Load custom background image when changed
    useEffect(() => {
      if (settings.backgroundType !== 'image' || !settings.backgroundImagePath) {
        bgImgRef.current = null;
        render();
        return;
      }
      let cancelled = false;
      loadCorsImage(toAssetUrl(settings.backgroundImagePath))
        .then((img) => {
          if (!cancelled) {
            bgImgRef.current = img;
            render();
          }
        })
        .catch(() => {
          if (!cancelled) {
            bgImgRef.current = null;
            render();
          }
        });
      return () => {
        cancelled = true;
      };
    }, [settings.backgroundType, settings.backgroundImagePath, render]);

    // Restore mask snapshot on Undo / Redo
    useEffect(() => {
      if (maskRestoreVersion === 0) return;
      const snap = maskHistory[historyIndex];
      const mCanvas = maskCanvasRef.current;
      if (!snap || !mCanvas) return;
      const mCtx = mCanvas.getContext('2d');
      if (!mCtx) return;
      mCtx.putImageData(snap, 0, 0);
      render();
    }, [maskRestoreVersion, maskHistory, historyIndex, render]);

    // Reset mask back to original AI output
    useEffect(() => {
      if (maskResetVersion === 0) return;
      const orig = originalMaskRef.current;
      const mCanvas = maskCanvasRef.current;
      if (!orig || !mCanvas) return;
      const mCtx = mCanvas.getContext('2d');
      if (!mCtx) return;
      const clone = new ImageData(new Uint8ClampedArray(orig.data), orig.width, orig.height);
      mCtx.putImageData(clone, 0, 0);
      pushMaskSnapshot(clone);
      render();
      pushToast('info', 'Mask reset to original AI prediction.');
    }, [maskResetVersion, pushMaskSnapshot, render, pushToast]);

    // Fit view trigger
    useEffect(() => {
      if (resetViewCounter > 0 && workSize.w > 0) {
        fitToViewport(workSize.w, workSize.h);
      }
    }, [resetViewCounter, workSize.w, workSize.h, fitToViewport]);

    // Re-render on any state change or resize
    useEffect(() => {
      render();
    }, [render]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const observer = new ResizeObserver(() => render());
      observer.observe(container);
      return () => observer.disconnect();
    }, [render]);

    // Space key for temporary panning
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
          setSpaceDown(true);
        }
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') setSpaceDown(false);
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, []);

    // Convert screen pointer coordinates into working image pixel coordinates
    const screenToImage = useCallback(
      (clientX: number, clientY: number) => {
        const container = containerRef.current;
        if (!container || workSize.w <= 0 || workSize.h <= 0) return null;
        const rect = container.getBoundingClientRect();
        const drawW = workSize.w * zoom;
        const drawH = workSize.h * zoom;
        const drawX = (rect.width - drawW) / 2 + pan.x;
        const drawY = (rect.height - drawH) / 2 + pan.y;

        return {
          x: (clientX - rect.left - drawX) / zoom,
          y: (clientY - rect.top - drawY) / zoom,
        };
      },
      [pan, workSize, zoom]
    );

    // Stamp a smooth radial brush dab onto maskCanvas
    const paintDab = useCallback(
      (x: number, y: number) => {
        const mCanvas = maskCanvasRef.current;
        if (!mCanvas) return;
        const mCtx = mCanvas.getContext('2d');
        if (!mCtx) return;

        const radius = Math.max(2, brushSize / 2 / zoom);
        const innerStop = Math.min(0.99, brushHardness / 100);

        mCtx.save();
        mCtx.globalCompositeOperation =
          activeTool === 'erase' ? 'destination-out' : 'source-over';

        const grad = mCtx.createRadialGradient(x, y, radius * innerStop, x, y, radius);
        grad.addColorStop(0, 'rgba(255,255,255,1)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');

        mCtx.fillStyle = grad;
        mCtx.beginPath();
        mCtx.arc(x, y, radius, 0, Math.PI * 2);
        mCtx.fill();
        mCtx.restore();
      },
      [activeTool, brushHardness, brushSize, zoom]
    );

    const paintStrokeTo = useCallback(
      (pt: { x: number; y: number }) => {
        const last = lastBrushPtRef.current;
        if (!last) {
          paintDab(pt.x, pt.y);
        } else {
          const dx = pt.x - last.x;
          const dy = pt.y - last.y;
          const dist = Math.hypot(dx, dy);
          const step = Math.max(1, (brushSize / 2 / zoom) * 0.2);
          const steps = Math.max(1, Math.ceil(dist / step));
          for (let i = 1; i <= steps; i++) {
            paintDab(last.x + (dx * i) / steps, last.y + (dy * i) / steps);
          }
        }
        lastBrushPtRef.current = pt;
        render();
      },
      [brushSize, paintDab, render, zoom]
    );

    // Interactive Magic Wand Erase on click (works after Local AI, Gemini AI, or Classic CV)
    const applyMagicWandErase = useCallback(
      (imgX: number, imgY: number) => {
        const srcCanvas = srcCanvasRef.current;
        const mCanvas = maskCanvasRef.current;
        if (!srcCanvas || !mCanvas) return;

        const w = srcCanvas.width;
        const h = srcCanvas.height;
        const sx = Math.floor(imgX);
        const sy = Math.floor(imgY);
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;

        const sCtx = srcCanvas.getContext('2d');
        const mCtx = mCanvas.getContext('2d');
        if (!sCtx || !mCtx) return;

        const srcData = sCtx.getImageData(0, 0, w, h).data;
        const maskImg = mCtx.getImageData(0, 0, w, h);
        const mData = maskImg.data;

        const seedOffset = (sy * w + sx) * 4;
        const tr = srcData[seedOffset];
        const tg = srcData[seedOffset + 1];
        const tb = srcData[seedOffset + 2];

        const colorDist0To100 = (r: number, g: number, b: number) => {
          const dr = r - tr;
          const dg = g - tg;
          const db = b - tb;
          return Math.sqrt(2 * dr * dr + 4 * dg * dg + 3 * db * db) / 7.6485;
        };

        const tol = Math.max(1, wandTolerance);
        const total = w * h;
        let erasedCount = 0;

        if (wandContiguous) {
          const visited = new Uint8Array(total);
          const queue = new Int32Array(total);
          let head = 0;
          let tail = 0;

          const startIdx = sy * w + sx;
          visited[startIdx] = 1;
          queue[tail++] = startIdx;

          while (head < tail) {
            const idx = queue[head++];
            const off = idx * 4;
            if (mData[off + 3] > 0) {
              mData[off + 3] = 0;
              erasedCount++;
            }

            const cx = idx % w;
            const cy = (idx - cx) / w;

            const tryPush = (nx: number, ny: number) => {
              const nIdx = ny * w + nx;
              if (visited[nIdx]) return;
              const nOff = nIdx * 4;
              if (colorDist0To100(srcData[nOff], srcData[nOff + 1], srcData[nOff + 2]) <= tol) {
                visited[nIdx] = 1;
                queue[tail++] = nIdx;
              }
            };

            if (cx > 0) tryPush(cx - 1, cy);
            if (cx + 1 < w) tryPush(cx + 1, cy);
            if (cy > 0) tryPush(cx, cy - 1);
            if (cy + 1 < h) tryPush(cx, cy + 1);
          }
        } else {
          for (let i = 0; i < total; i++) {
            const off = i * 4;
            if (
              mData[off + 3] > 0 &&
              colorDist0To100(srcData[off], srcData[off + 1], srcData[off + 2]) <= tol
            ) {
              mData[off + 3] = 0;
              erasedCount++;
            }
          }
        }

        // Optional morphological erosion passes to trim lingering pink/green fringe
        const passes = Math.min(2, Math.max(0, wandTrimPx));
        if (passes > 0 && erasedCount > 0) {
          let cur = new Uint8Array(total);
          for (let i = 0; i < total; i++) cur[i] = mData[i * 4 + 3];
          let nxt = new Uint8Array(total);

          for (let p = 0; p < passes; p++) {
            for (let y = 0; y < h; y++) {
              for (let x = 0; x < w; x++) {
                let minA = 255;
                for (let dy = -1; dy <= 1; dy++) {
                  const ny = y + dy;
                  if (ny < 0 || ny >= h) continue;
                  const row = ny * w;
                  for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx;
                    if (nx < 0 || nx >= w) continue;
                    const v = cur[row + nx];
                    if (v < minA) minA = v;
                  }
                }
                nxt[y * w + x] = minA;
              }
            }
            const tmp = cur;
            cur = nxt;
            nxt = tmp;
          }
          for (let i = 0; i < total; i++) mData[i * 4 + 3] = cur[i];
        }

        if (erasedCount > 0) {
          mCtx.putImageData(maskImg, 0, 0);
          pushMaskSnapshot(new ImageData(new Uint8ClampedArray(mData), w, h));
          render();
          pushToast(
            'info',
            wandContiguous
              ? `Area warna dibersihkan (${erasedCount.toLocaleString()} px). Tekan Ctrl+Z untuk Undo.`
              : `Seluruh warna serupa dibersihkan (${erasedCount.toLocaleString()} px). Tekan Ctrl+Z untuk Undo.`
          );
        }
      },
      [wandContiguous, wandTolerance, wandTrimPx, pushMaskSnapshot, render, pushToast]
    );

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!activeJob) return;

      // Pan via Pan tool, Space+drag, or middle mouse button
      if (activeTool === 'pan' || spaceDown || e.button === 1) {
        panningRef.current = true;
        panStartRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (e.button !== 0) return;

      // Crop rectangle drawing
      if (activeTool === 'crop') {
        const pt = screenToImage(e.clientX, e.clientY);
        if (!pt) return;
        cropDragRef.current = {
          x: Math.max(0, Math.min(workSize.w, pt.x)),
          y: Math.max(0, Math.min(workSize.h, pt.y)),
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      // Magic Wand Erase click
      if (activeTool === 'wand' && activeJob.maskTempPath) {
        const pt = screenToImage(e.clientX, e.clientY);
        if (pt) applyMagicWandErase(pt.x, pt.y);
        return;
      }

      // Erase / Restore brush
      if ((activeTool === 'erase' || activeTool === 'restore') && activeJob.maskTempPath) {
        const pt = screenToImage(e.clientX, e.clientY);
        if (!pt) return;
        drawingRef.current = true;
        lastBrushPtRef.current = null;
        paintStrokeTo(pt);
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const container = containerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }

      if (panningRef.current && panStartRef.current) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        setPan({ x: panStartRef.current.px + dx, y: panStartRef.current.py + dy });
        return;
      }

      if (cropDragRef.current && activeJob && workSize.w > 0 && workSize.h > 0) {
        const pt = screenToImage(e.clientX, e.clientY);
        if (!pt) return;
        const endX = Math.max(0, Math.min(workSize.w, pt.x));
        const endY = Math.max(0, Math.min(workSize.h, pt.y));
        const start = cropDragRef.current;
        const rx = Math.min(start.x, endX);
        const ry = Math.min(start.y, endY);
        const rw = Math.abs(endX - start.x);
        const rh = Math.abs(endY - start.y);

        if (rw >= 4 && rh >= 4) {
          const sx = activeJob.originalWidth / workSize.w;
          const sy = activeJob.originalHeight / workSize.h;
          const crop: CropRect = {
            x: Math.round(rx * sx),
            y: Math.round(ry * sy),
            width: Math.max(1, Math.round(rw * sx)),
            height: Math.max(1, Math.round(rh * sy)),
          };
          updateSettings({ crop });
        }
        return;
      }

      if (drawingRef.current) {
        const pt = screenToImage(e.clientX, e.clientY);
        if (pt) paintStrokeTo(pt);
      }
    };

    const handlePointerUp = () => {
      if (panningRef.current) {
        panningRef.current = false;
        panStartRef.current = null;
      }
      if (cropDragRef.current) {
        cropDragRef.current = null;
      }
      if (drawingRef.current) {
        drawingRef.current = false;
        lastBrushPtRef.current = null;
        const mCanvas = maskCanvasRef.current;
        if (mCanvas) {
          const mCtx = mCanvas.getContext('2d');
          if (mCtx) {
            pushMaskSnapshot(mCtx.getImageData(0, 0, mCanvas.width, mCanvas.height));
          }
        }
      }
    };

    const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
      if (!activeJob) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(0.1, Math.min(8, zoom * factor));
      setZoom(nextZoom);
    };

    const handleApplyCropPreset = (ratio: number | null) => {
      if (!activeJob) return;
      if (ratio === null) {
        updateSettings({ crop: undefined });
        return;
      }
      const ow = activeJob.originalWidth;
      const oh = activeJob.originalHeight;
      let cw = ow;
      let ch = Math.round(ow / ratio);
      if (ch > oh) {
        ch = oh;
        cw = Math.round(oh * ratio);
      }
      updateSettings({
        crop: {
          x: Math.round((ow - cw) / 2),
          y: Math.round((oh - ch) / 2),
          width: cw,
          height: ch,
        },
      });
    };

    const showBrushCursor =
      Boolean(activeJob?.maskTempPath) &&
      (activeTool === 'erase' || activeTool === 'restore') &&
      !spaceDown &&
      cursorPos !== null;

    const cursorClass =
      activeTool === 'pan' || spaceDown
        ? 'cursor-grab active:cursor-grabbing'
        : activeTool === 'crop' || activeTool === 'wand'
          ? 'cursor-crosshair'
          : showBrushCursor
            ? 'cursor-none'
            : 'cursor-default';

    return (
      <div className="relative flex h-full w-full flex-1 flex-col overflow-hidden bg-slate-100 dark:bg-slate-950">
        {/* Main Interactive Viewport */}
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            setCursorPos(null);
            handlePointerUp();
          }}
          onWheel={handleWheel}
          className={`relative flex-1 overflow-hidden select-none ${cursorClass}`}
        >
          <canvas ref={displayCanvasRef} className="block h-full w-full" />

          {/* Empty state dropzone */}
          {!activeJob && (
            <div className="pointer-events-auto absolute inset-0 flex items-center justify-center p-8">
              <button
                type="button"
                onClick={onOpenImage}
                className="group flex max-w-md flex-col items-center rounded-3xl border-2 border-dashed border-slate-300 bg-white/70 px-12 py-14 text-center shadow-sm backdrop-blur transition hover:border-emerald-500 hover:bg-white dark:border-slate-700 dark:bg-slate-900/60 dark:hover:border-emerald-500 dark:hover:bg-slate-900/90"
              >
                <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-500 transition group-hover:scale-105 group-hover:bg-emerald-500/20">
                  <ImagePlus className="h-8 w-8" />
                </div>
                <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">
                  Open an image to start
                </h2>
                <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                  Supports PNG, JPG, and WebP. All AI processing runs 100% locally on your computer
                  with no resolution limits.
                </p>
                <span className="mt-6 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition group-hover:bg-emerald-500">
                  Choose Image
                </span>
              </button>
            </div>
          )}

          {/* Processing Overlay */}
          {activeJob?.status === 'processing' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px]">
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900/95 px-8 py-6 text-slate-100 shadow-2xl">
                <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                <div className="text-sm font-medium">Removing background locally...</div>
                <div className="text-xs text-slate-400">
                  Running ONNX segmentation on your device
                </div>
              </div>
            </div>
          )}

          {/* Before / After Slider */}
          {activeJob?.maskTempPath && showSplitView && (
            <BeforeAfterSlider
              position={splitPos}
              onChange={setSplitPos}
              containerRef={containerRef}
            />
          )}

          {/* Custom Brush Cursor Ring */}
          {showBrushCursor && cursorPos && (
            <div
              className="pointer-events-none absolute z-30 rounded-full border-2 shadow-sm"
              style={{
                width: brushSize,
                height: brushSize,
                left: cursorPos.x,
                top: cursorPos.y,
                transform: 'translate(-50%, -50%)',
                borderColor: activeTool === 'erase' ? '#f43f5e' : '#10b981',
                backgroundColor:
                  activeTool === 'erase' ? 'rgba(244,63,94,0.14)' : 'rgba(16,185,129,0.14)',
              }}
            />
          )}

          {/* Top-left Metadata Badges */}
          {activeJob && (
            <div className="pointer-events-none absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2">
              <div className="rounded-full border border-slate-300/70 bg-white/85 px-3 py-1 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur dark:border-slate-700/70 dark:bg-slate-900/85 dark:text-slate-200">
                {activeJob.fileName} · {activeJob.originalWidth}×{activeJob.originalHeight}px
              </div>
              {workSize.isProxy && (
                <div className="rounded-full bg-amber-500/90 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm">
                  Proxy Preview (Full-res Export)
                </div>
              )}
            </div>
          )}

          {/* Zoom Controls (Bottom-right) */}
          {activeJob && (
            <div className="absolute right-4 bottom-4 z-30 flex items-center gap-1 rounded-xl border border-slate-300/80 bg-white/95 p-1 text-xs shadow-lg backdrop-blur dark:border-slate-700/80 dark:bg-slate-900/95">
              <button
                type="button"
                onClick={() => setZoom(zoom * 0.85)}
                className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[46px] text-center font-mono text-[11px] text-slate-700 dark:text-slate-200">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom(zoom * 1.18)}
                className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => workSize.w > 0 && fitToViewport(workSize.w, workSize.h)}
                className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                title="Fit to view (0)"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Floating Brush / Crop Bar */}
          <BrushTool
            hasMask={Boolean(activeJob?.maskTempPath)}
            onApplyCropPreset={handleApplyCropPreset}
          />
        </div>
      </div>
    );
  }
);

EditorCanvas.displayName = 'EditorCanvas';
