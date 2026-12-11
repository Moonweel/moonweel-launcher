import React, { useEffect, useRef, useState } from 'react';
import { SkinVariant } from '../types';

interface FaceSet {
  front: string;
  back: string;
  left: string;
  right: string;
  top: string;
  bottom: string;
}

interface ParsedSkinParts {
  head: FaceSet;
  hat?: FaceSet;
  body: FaceSet;
  jacket?: FaceSet;
  rightArm: FaceSet;
  rightSleeve?: FaceSet;
  leftArm: FaceSet;
  leftSleeve?: FaceSet;
  rightLeg: FaceSet;
  rightPant?: FaceSet;
  leftLeg: FaceSet;
  leftPant?: FaceSet;
  armWidth: number;
}

function cropFace(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  flipX = false,
  flipY = false,
  shade = 1
): string {
  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.save();
  ctx.translate(flipX ? sw : 0, flipY ? sh : 0);
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  ctx.restore();
  // Bake directional shading onto the bitmap instead of using CSS filter:brightness(),
  // which breaks Chromium preserve-3d depth sorting when viewing the model from behind.
  if (shade !== 1) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    if (shade < 1) {
      ctx.fillStyle = `rgba(0, 0, 0, ${(1 - shade).toFixed(3)})`;
    } else {
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.4, shade - 1).toFixed(3)})`;
    }
    ctx.fillRect(0, 0, sw, sh);
    ctx.restore();
  }
  return c.toDataURL();
}

function regionHasPixels(img: HTMLImageElement, x: number, y: number, w: number, h: number): boolean {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 10) return true;
  }
  return false;
}

function buildBoxFaces(img: HTMLImageElement, u: number, v: number, w: number, h: number, d: number, mirror = false): FaceSet {
  const rightSrc = mirror ? u + d + w : u;
  const leftSrc = mirror ? u : u + d + w;
  return {
    front: cropFace(img, u + d, v + d, w, h, mirror, false, 1),
    back: cropFace(img, u + d + w + d, v + d, w, h, mirror, false, 0.85),
    right: cropFace(img, rightSrc, v + d, d, h, mirror, false, 0.91),
    left: cropFace(img, leftSrc, v + d, d, h, mirror, false, 0.87),
    top: cropFace(img, u + d, v, w, d, mirror, false, 1.06),
    bottom: cropFace(img, u + d + w, v, w, d, mirror, true, 0.74)
  };
}

function loadSkinImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function parseSkinParts(img: HTMLImageElement, variant: SkinVariant): ParsedSkinParts {
  const isModern = img.height >= 64;
  const aw = variant === 'slim' ? 3 : 4;
  const parts: ParsedSkinParts = {
    head: buildBoxFaces(img, 0, 0, 8, 8, 8),
    body: buildBoxFaces(img, 16, 16, 8, 12, 4),
    rightArm: buildBoxFaces(img, 40, 16, aw, 12, 4),
    leftArm: isModern ? buildBoxFaces(img, 32, 48, aw, 12, 4) : buildBoxFaces(img, 40, 16, aw, 12, 4, true),
    rightLeg: buildBoxFaces(img, 0, 16, 4, 12, 4),
    leftLeg: isModern ? buildBoxFaces(img, 16, 48, 4, 12, 4) : buildBoxFaces(img, 0, 16, 4, 12, 4, true),
    armWidth: aw
  };
  if (regionHasPixels(img, 32, 0, 32, 16)) {
    parts.hat = buildBoxFaces(img, 32, 0, 8, 8, 8);
  }
  if (isModern) {
    if (regionHasPixels(img, 16, 32, 24, 16)) parts.jacket = buildBoxFaces(img, 16, 32, 8, 12, 4);
    if (regionHasPixels(img, 40, 32, 16, 16)) parts.rightSleeve = buildBoxFaces(img, 40, 32, aw, 12, 4);
    if (regionHasPixels(img, 48, 48, 16, 16)) parts.leftSleeve = buildBoxFaces(img, 48, 48, aw, 12, 4);
    if (regionHasPixels(img, 0, 32, 16, 16)) parts.rightPant = buildBoxFaces(img, 0, 32, 4, 12, 4);
    if (regionHasPixels(img, 0, 48, 16, 16)) parts.leftPant = buildBoxFaces(img, 0, 48, 4, 12, 4);
  }
  return parts;
}

const VoxelBox: React.FC<{
  faces: FaceSet;
  w: number;
  h: number;
  d: number;
  unit: number;
  overlay?: boolean;
}> = ({ faces, w, h, d, unit, overlay = false }) => {
  const pad = overlay ? 0.52 : 0;
  const pxW = (w + pad) * unit;
  const pxH = (h + pad) * unit;
  const pxD = (d + pad) * unit;
  const common: React.CSSProperties = {
    position: 'absolute',
    left: '50%',
    top: '50%',
    imageRendering: 'pixelated',
    backgroundSize: '100% 100%',
    backgroundRepeat: 'no-repeat',
    backfaceVisibility: 'hidden'
  };
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, transformStyle: 'preserve-3d' }}>
      {/* Front */}
      <div
        style={{
          ...common,
          width: pxW,
          height: pxH,
          marginLeft: -pxW / 2,
          marginTop: -pxH / 2,
          backgroundImage: `url(${faces.front})`,
          transform: `translateZ(${pxD / 2}px)`
        }}
      />
      {/* Back */}
      <div
        style={{
          ...common,
          width: pxW,
          height: pxH,
          marginLeft: -pxW / 2,
          marginTop: -pxH / 2,
          backgroundImage: `url(${faces.back})`,
          transform: `rotateY(180deg) translateZ(${pxD / 2}px)`
        }}
      />
      {/* Right side (character right / viewer left) */}
      <div
        style={{
          ...common,
          width: pxD,
          height: pxH,
          marginLeft: -pxD / 2,
          marginTop: -pxH / 2,
          backgroundImage: `url(${faces.right})`,
          transform: `rotateY(-90deg) translateZ(${pxW / 2}px)`
        }}
      />
      {/* Left side (character left / viewer right) */}
      <div
        style={{
          ...common,
          width: pxD,
          height: pxH,
          marginLeft: -pxD / 2,
          marginTop: -pxH / 2,
          backgroundImage: `url(${faces.left})`,
          transform: `rotateY(90deg) translateZ(${pxW / 2}px)`
        }}
      />
      {/* Top */}
      <div
        style={{
          ...common,
          width: pxW,
          height: pxD,
          marginLeft: -pxW / 2,
          marginTop: -pxD / 2,
          backgroundImage: `url(${faces.top})`,
          transform: `rotateX(90deg) translateZ(${pxH / 2}px)`
        }}
      />
      {/* Bottom */}
      <div
        style={{
          ...common,
          width: pxW,
          height: pxD,
          marginLeft: -pxW / 2,
          marginTop: -pxD / 2,
          backgroundImage: `url(${faces.bottom})`,
          transform: `rotateX(-90deg) translateZ(${pxH / 2}px)`
        }}
      />
    </div>
  );
};

interface SkinViewer3DProps {
  src: string;
  variant: SkinVariant;
  username?: string;
  unit?: number;
  rotY: number;
  rotX: number;
  onRotate: (rx: number, ry: number) => void;
}

export const SkinViewer3D: React.FC<SkinViewer3DProps> = ({
  src,
  variant,
  username,
  unit = 7.4,
  rotY,
  rotX,
  onRotate
}) => {
  const [parts, setParts] = useState<ParsedSkinParts | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number; rx: number; ry: number }>({
    active: false,
    x: 0,
    y: 0,
    rx: rotX,
    ry: rotY
  });

  useEffect(() => {
    let cancelled = false;
    loadSkinImage(src)
      .then((img) => {
        if (!cancelled) setParts(parseSkinParts(img, variant));
      })
      .catch(() => {
        if (!cancelled) setParts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [src, variant]);

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { active: true, x: e.clientX, y: e.clientY, rx: rotX, ry: rotY };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    const nextY = dragRef.current.ry + dx * 0.72;
    const nextX = Math.max(-55, Math.min(45, dragRef.current.rx - dy * 0.48));
    onRotate(nextX, nextY);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    }
  };

  const aw = parts?.armWidth || (variant === 'slim' ? 3 : 4);

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className="relative flex flex-col items-center justify-center cursor-grab active:cursor-grabbing select-none touch-none"
      style={{ width: 220, height: 310, perspective: 720 }}
    >
      {username && (
        <div className="mb-4 px-2.5 py-0.5 rounded-md bg-black/50 border border-white/10 text-[13px] font-bold tracking-wide text-white mw-keep-white shadow-sm">
          {username}
        </div>
      )}

      {/* Soft floor shadow kept outside preserve-3d so it never clips limbs from behind */}
      <div
        className="pointer-events-none absolute rounded-full bg-black/45 blur-md"
        style={{ width: unit * 15, height: unit * 4, bottom: 14 }}
      />

      <div className="relative flex items-center justify-center" style={{ width: 180, height: 245, transformStyle: 'preserve-3d' }}>

        {parts ? (
          <div
            style={{
              position: 'relative',
              transformStyle: 'preserve-3d',
              transform: `rotateX(${rotX}deg) rotateY(${rotY}deg)`
            }}
          >
            {/* Head (y = -12) */}
            <div style={{ position: 'absolute', transformStyle: 'preserve-3d', transform: `translateY(${-12 * unit}px) rotateY(-4deg)` }}>
              <VoxelBox faces={parts.head} w={8} h={8} d={8} unit={unit} />
              {parts.hat && <VoxelBox faces={parts.hat} w={8} h={8} d={8} unit={unit} overlay />}
            </div>

            {/* Body (y = -2) */}
            <div style={{ position: 'absolute', transformStyle: 'preserve-3d', transform: `translateY(${-2 * unit}px)` }}>
              <VoxelBox faces={parts.body} w={8} h={12} d={4} unit={unit} />
              {parts.jacket && <VoxelBox faces={parts.jacket} w={8} h={12} d={4} unit={unit} overlay />}
            </div>

            {/* Right Arm (character right / viewer left) */}
            <div
              style={{
                position: 'absolute',
                transformStyle: 'preserve-3d',
                transform: `translate3d(${-(4 + aw / 2) * unit}px, ${-2 * unit}px, 0) rotateX(6deg) rotateZ(2.5deg)`
              }}
            >
              <VoxelBox faces={parts.rightArm} w={aw} h={12} d={4} unit={unit} />
              {parts.rightSleeve && <VoxelBox faces={parts.rightSleeve} w={aw} h={12} d={4} unit={unit} overlay />}
            </div>

            {/* Left Arm (character left / viewer right) */}
            <div
              style={{
                position: 'absolute',
                transformStyle: 'preserve-3d',
                transform: `translate3d(${(4 + aw / 2) * unit}px, ${-2 * unit}px, 0) rotateX(-6deg) rotateZ(-2.5deg)`
              }}
            >
              <VoxelBox faces={parts.leftArm} w={aw} h={12} d={4} unit={unit} />
              {parts.leftSleeve && <VoxelBox faces={parts.leftSleeve} w={aw} h={12} d={4} unit={unit} overlay />}
            </div>

            {/* Right Leg */}
            <div
              style={{
                position: 'absolute',
                transformStyle: 'preserve-3d',
                transform: `translate3d(${-2 * unit}px, ${10 * unit}px, 0) rotateX(-3deg)`
              }}
            >
              <VoxelBox faces={parts.rightLeg} w={4} h={12} d={4} unit={unit} />
              {parts.rightPant && <VoxelBox faces={parts.rightPant} w={4} h={12} d={4} unit={unit} overlay />}
            </div>

            {/* Left Leg */}
            <div
              style={{
                position: 'absolute',
                transformStyle: 'preserve-3d',
                transform: `translate3d(${2 * unit}px, ${10 * unit}px, 0) rotateX(3deg)`
              }}
            >
              <VoxelBox faces={parts.leftLeg} w={4} h={12} d={4} unit={unit} />
              {parts.leftPant && <VoxelBox faces={parts.leftPant} w={4} h={12} d={4} unit={unit} overlay />}
            </div>
          </div>
        ) : (
          <div className="w-16 h-32 rounded-xl bg-surface animate-pulse" />
        )}
      </div>
    </div>
  );
};

/** Fast crisp 2D full-body front renderer for skin gallery cards */
export const SkinThumb: React.FC<{ src: string; variant: SkinVariant; height?: number }> = ({
  src,
  variant,
  height = 128
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSkinImage(src)
      .then((img) => {
        if (cancelled || !canvasRef.current) return;
        const c = canvasRef.current;
        const ctx = c.getContext('2d')!;
        const s = 4;
        c.width = 16 * s;
        c.height = 32 * s;
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.imageSmoothingEnabled = false;
        const modern = img.height >= 64;
        const aw = variant === 'slim' ? 3 : 4;
        const axL = 4 - aw;
        const draw = (sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw = sw, dh = sh) => {
          ctx.drawImage(img, sx, sy, sw, sh, dx * s, dy * s, dw * s, dh * s);
        };
        // Head + hat
        draw(8, 8, 8, 8, 4, 0);
        draw(40, 8, 8, 8, 3.6, -0.4, 8.8, 8.8);
        // Body + jacket
        draw(20, 20, 8, 12, 4, 8);
        if (modern) draw(20, 36, 8, 12, 4, 8);
        // Right arm (viewer left)
        draw(44, 20, aw, 12, axL, 8);
        if (modern) draw(44, 36, aw, 12, axL, 8);
        // Left arm (viewer right)
        if (modern) {
          draw(36, 52, aw, 12, 12, 8);
          draw(52, 52, aw, 12, 12, 8);
        } else {
          ctx.save();
          ctx.translate((12 + aw) * s, 8 * s);
          ctx.scale(-1, 1);
          ctx.drawImage(img, 44, 20, aw, 12, 0, 0, aw * s, 12 * s);
          ctx.restore();
        }
        // Right leg (viewer left)
        draw(4, 20, 4, 12, 4, 20);
        if (modern) draw(4, 36, 4, 12, 4, 20);
        // Left leg (viewer right)
        if (modern) {
          draw(20, 52, 4, 12, 8, 20);
          draw(4, 52, 4, 12, 8, 20);
        } else {
          ctx.save();
          ctx.translate(12 * s, 20 * s);
          ctx.scale(-1, 1);
          ctx.drawImage(img, 4, 20, 4, 12, 0, 0, 4 * s, 12 * s);
          ctx.restore();
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [src, variant]);

  return (
    <canvas
      ref={canvasRef}
      className="pixelated drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)]"
      style={{ height, width: height / 2 }}
    />
  );
};

/** Crisp pixel-art head + hat overlay avatar compatible with both 64×64 and 64×32 Minecraft skins */
export const SkinHeadAvatar: React.FC<{ src: string; size?: number; className?: string }> = ({
  src,
  size = 40,
  className = ''
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadSkinImage(src)
      .then((img) => {
        if (cancelled || !canvasRef.current) return;
        const c = canvasRef.current;
        const res = Math.max(32, size * 2);
        c.width = res;
        c.height = res;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, res, res);
        ctx.imageSmoothingEnabled = false;
        const pad = Math.round(res * 0.04);
        ctx.drawImage(img, 8, 8, 8, 8, pad, pad, res - pad * 2, res - pad * 2);
        ctx.drawImage(img, 40, 8, 8, 8, 0, 0, res, res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [src, size]);

  return (
    <canvas
      ref={canvasRef}
      className={`pixelated block ${className}`}
      style={{ width: size, height: size }}
    />
  );
};
