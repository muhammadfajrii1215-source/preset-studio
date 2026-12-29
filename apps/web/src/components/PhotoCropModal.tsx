import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CloseIcon } from './StudioIcons.js';
import {
  computeCoverCropRect,
  DEFAULT_CROP_TRANSFORM,
  formatAspectRatioLabel,
  type CropTransform,
} from '../import/imageCropper.js';

export interface PhotoCropModalProps {
  slotLabel: string;
  sourceBlob: Blob;
  targetAspect: number;
  initialCrop: CropTransform;
  onCancel: () => void;
  onApply: (crop: CropTransform) => void;
}

export function PhotoCropModal({
  slotLabel,
  sourceBlob,
  targetAspect,
  initialCrop,
  onCancel,
  onApply,
}: PhotoCropModalProps) {
  const [crop, setCrop] = useState<CropTransform>(initialCrop);
  const [imgUrl, setImgUrl] = useState<string>('');
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgObjRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffX: number;
    startOffY: number;
  } | null>(null);

  // Load object URL for sourceBlob
  useEffect(() => {
    const url = URL.createObjectURL(sourceBlob);
    setImgUrl(url);
    const img = new Image();
    img.onload = () => {
      imgObjRef.current = img;
      setImgDims({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = url;
    return () => {
      URL.revokeObjectURL(url);
      imgObjRef.current = null;
    };
  }, [sourceBlob]);

  // Compute preview canvas dimensions matching targetAspect
  const maxBox = 340;
  const boxW = targetAspect >= 1 ? maxBox : Math.round(maxBox * targetAspect);
  const boxH = targetAspect >= 1 ? Math.round(maxBox / targetAspect) : maxBox;

  // Draw live crop preview on 2D canvas (instant & super lightweight)
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    const img = imgObjRef.current;
    if (!canvas || !img || !imgDims) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(boxW * dpr));
    const ch = Math.max(1, Math.round(boxH * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    const rect = computeCoverCropRect(imgDims.w, imgDims.h, targetAspect, crop, 1080);
    ctx.clearRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, cw, ch);

    // Subtle rule-of-thirds guide lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = Math.max(1, dpr);
    ctx.beginPath();
    ctx.moveTo(cw / 3, 0);
    ctx.lineTo(cw / 3, ch);
    ctx.moveTo((cw * 2) / 3, 0);
    ctx.lineTo((cw * 2) / 3, ch);
    ctx.moveTo(0, ch / 3);
    ctx.lineTo(cw, ch / 3);
    ctx.moveTo(0, (ch * 2) / 3);
    ctx.lineTo(cw, (ch * 2) / 3);
    ctx.stroke();
  }, [imgDims, targetAspect, crop, boxW, boxH, imgUrl]);

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffX: crop.offsetX,
      startOffY: crop.offsetY,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    // Sensitivity scales smoothly with box size
    const nextX = Math.max(-1, Math.min(1, drag.startOffX + (dx / Math.max(120, boxW)) * 2.2));
    const nextY = Math.max(-1, Math.min(1, drag.startOffY + (dy / Math.max(120, boxH)) * 2.2));
    setCrop((prev) => ({ ...prev, offsetX: nextX, offsetY: nextY }));
  };

  const handlePointerUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  return (
    <div className="sts-modal-backdrop" onClick={onCancel}>
      <div className="sts-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="sts-card-header">
          <div>
            <div className="sts-card-title">Crop {slotLabel}</div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: '#4b5563', marginTop: 2 }}>
              Rasio terkunci <strong>{formatAspectRatioLabel(targetAspect)}</strong> (otomatis anti-gepeng) · Geser foto untuk atur posisi
            </div>
          </div>
          <button type="button" className="sts-btn sts-btn-sm" aria-label="Tutup" onClick={onCancel}>
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="sts-crop-stage">
          <canvas
            ref={previewCanvasRef}
            className="sts-crop-canvas"
            style={{ width: boxW, height: boxH }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>

        <div className="sts-crop-controls">
          <div className="sts-row" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13, fontWeight: 800 }}>Zoom</span>
            <span className="sts-time">{crop.zoom.toFixed(2)}×</span>
          </div>
          <input
            type="range"
            className="sts-scrubber"
            min={1}
            max={3}
            step={0.02}
            value={crop.zoom}
            onChange={(e) => setCrop((prev) => ({ ...prev, zoom: Number(e.target.value) }))}
          />
        </div>

        <div className="sts-row" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="sts-btn sts-btn-sm"
            onClick={() => setCrop(DEFAULT_CROP_TRANSFORM)}
          >
            Atur Ulang
          </button>
          <div className="sts-row">
            <button type="button" className="sts-btn sts-btn-sm" onClick={onCancel}>
              Batal
            </button>
            <button
              type="button"
              className="sts-btn sts-btn-primary sts-btn-sm"
              onClick={() => onApply(crop)}
            >
              Terapkan Crop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
