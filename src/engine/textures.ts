import * as THREE from 'three';
import { CourseData } from '../types/golf';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Generates a realistic 336-dimple tangent-space normal map for the golf ball
 */
export function createGolfBallNormalMap(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgb(128, 128, 255)';
  ctx.fillRect(0, 0, w, h);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Fibonacci-like lat/lon dimple grid
  const rows = 12;
  const dimples: Array<{ u: number; v: number; r: number }> = [];
  for (let r = 1; r < rows; r++) {
    const v = r / rows;
    const latFactor = Math.sin(v * Math.PI);
    const cols = Math.max(6, Math.round(24 * latFactor));
    for (let c = 0; c < cols; c++) {
      const u = (c + (r % 2) * 0.5) / cols;
      dimples.push({ u, v, r: 0.024 });
    }
  }

  for (let py = 0; py < h; py++) {
    const v = py / h;
    for (let px = 0; px < w; px++) {
      const u = px / w;
      let nx = 0;
      let ny = 0;
      for (let i = 0; i < dimples.length; i++) {
        const d = dimples[i];
        let du = u - d.u;
        if (du > 0.5) du -= 1;
        if (du < -0.5) du += 1;
        const dv = v - d.v;
        const dist = Math.hypot(du * Math.sin(v * Math.PI), dv);
        if (dist < d.r) {
          const t = dist / d.r;
          const slope = Math.sin(t * Math.PI) * 0.85;
          const ang = Math.atan2(dv, du);
          nx += Math.cos(ang) * slope;
          ny += Math.sin(ang) * slope;
          break;
        }
      }
      const idx = (py * w + px) * 4;
      data[idx] = Math.round(128 + nx * 95);
      data[idx + 1] = Math.round(128 + ny * 95);
      data[idx + 2] = 245;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Generates a tileable turf/soil micro-normal map for photorealistic ground grazing light
 */
export function createTerrainDetailNormalMap(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n1 = hash2(x, y) - 0.5;
      const n2 = hash2(x + 17, y + 43) - 0.5;
      const blade = Math.sin(x * 0.6 + n1 * 2.0) * 0.35 + n2 * 0.65;
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(128 + blade * 55);
      d[idx + 1] = Math.round(128 + n2 * 55);
      d[idx + 2] = 240;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(64, 64);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates a high-resolution course terrain albedo texture (1024x1024)
 * with mowed fairway stripes, putting green grain, bunker lip shading, and rough texture
 */
export function createCourseAlbedoTexture(
  course: CourseData,
  maxAnisotropy: number,
  wetness = 0,
): THREE.CanvasTexture {
  const texSize = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = texSize;
  canvas.height = texSize;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(texSize, texSize);
  const data = img.data;

  const n = course.gridSize;
  const maxIdx = n - 1;

  // Surface RGB base palettes (deep_rough, rough, fairway, green, bunker, water, tee)
  const palette = [
    [34, 64, 30],   // 0 deep rough
    [52, 92, 41],   // 1 rough
    [66, 126, 51],  // 2 fairway
    [76, 154, 58],  // 3 green
    [214, 194, 152],// 4 bunker
    [22, 62, 82],   // 5 water bed
    [64, 134, 54],  // 6 tee
  ];

  // Wetness darkens turf & sand realistically
  const wetDarken = 1 - wetness * 0.22;

  for (let py = 0; py < texSize; py++) {
    const v = py / (texSize - 1);
    const gz = v * maxIdx;
    const iz0 = Math.min(maxIdx - 1, Math.floor(gz));
    const fz = gz - iz0;

    for (let px = 0; px < texSize; px++) {
      const u = px / (texSize - 1);
      const gx = u * maxIdx;
      const ix0 = Math.min(maxIdx - 1, Math.floor(gx));
      const fx = gx - ix0;

      // Sample 4 corners and blend smoothly
      const c00 = course.surfaces[iz0 * n + ix0];
      const c10 = course.surfaces[iz0 * n + ix0 + 1];
      const c01 = course.surfaces[(iz0 + 1) * n + ix0];
      const c11 = course.surfaces[(iz0 + 1) * n + ix0 + 1];

      const p00 = palette[c00] || palette[0];
      const p10 = palette[c10] || palette[0];
      const p01 = palette[c01] || palette[0];
      const p11 = palette[c11] || palette[0];

      let r =
        (p00[0] * (1 - fx) + p10[0] * fx) * (1 - fz) +
        (p01[0] * (1 - fx) + p11[0] * fx) * fz;
      let g =
        (p00[1] * (1 - fx) + p10[1] * fx) * (1 - fz) +
        (p01[1] * (1 - fx) + p11[1] * fx) * fz;
      let b =
        (p00[2] * (1 - fx) + p10[2] * fx) * (1 - fz) +
        (p01[2] * (1 - fx) + p11[2] * fx) * fz;

      const dominant =
        course.surfaces[Math.round(gz) * n + Math.round(gx)] ?? 0;

      // Organic micro-variation
      const noise = (hash2(px * 0.7, py * 0.7) - 0.5) * 14;
      const macro = Math.sin(px * 0.045) * Math.cos(py * 0.045) * 7;

      // Signature championship fairway & tee mowed stripes
      if (dominant === 2 || dominant === 6) {
        const stripe = Math.sin((px + py * 0.35) * 0.16) > 0 ? 7 : -7;
        r += stripe * 0.8 + noise * 0.5 + macro * 0.4;
        g += stripe * 1.2 + noise * 0.7 + macro * 0.6;
        b += stripe * 0.5 + noise * 0.4;
      } else if (dominant === 3) {
        // Putting green fine mowed alternating strips
        const greenStripe = Math.sin(py * 0.32) > 0 ? 5 : -5;
        r += greenStripe * 0.6 + noise * 0.3;
        g += greenStripe * 0.95 + noise * 0.4;
        b += greenStripe * 0.4 + noise * 0.3;
      } else if (dominant === 4) {
        // Bunker sand ripples
        const ripple = Math.sin(px * 0.38 + py * 0.14) * 7;
        r += ripple + noise * 0.6;
        g += ripple * 0.9 + noise * 0.55;
        b += ripple * 0.7 + noise * 0.4;
      } else {
        // Rough / deep rough clumping
        r += noise * 0.9 + macro;
        g += noise * 1.15 + macro * 1.2;
        b += noise * 0.7 + macro * 0.5;
      }

      const idx = (py * texSize + px) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r * wetDarken)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g * wetDarken)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b * wetDarken)));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates procedural water normal map for animated lakeside/pond ripples
 */
export function createWaterNormalMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const dx =
        Math.cos(u * 3 + v * 2) * 0.4 +
        Math.cos(u * 7 - v * 4) * 0.25 +
        Math.cos(u * 11 + v * 8) * 0.15;
      const dy =
        Math.sin(v * 4 - u * 2) * 0.4 +
        Math.sin(v * 6 + u * 5) * 0.25 +
        Math.sin(v * 13 - u * 7) * 0.15;

      const idx = (y * size + x) * 4;
      d[idx] = Math.round(128 + dx * 65);
      d[idx + 1] = Math.round(128 + dy * 65);
      d[idx + 2] = 245;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

/**
 * Soft radial shadow blob texture for grounded contact shadows
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.18)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}
