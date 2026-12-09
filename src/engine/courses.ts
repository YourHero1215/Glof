import type {
  CourseData,
  CourseObstacle,
  TerrainSurface,
  WeatherParams,
  WeatherPreset,
} from '../types/golf';

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherParams> = {
  golden_hour: {
    id: 'golden_hour',
    label: 'Golden Hour Clear',
    description: 'Warm low sun, crisp air, firm running fairways',
    airDensityKgM3: 1.21,
    turfWetness: 0.08,
    rainIntensity: 0,
    fogDensity: 0.0012,
    sunElevationDeg: 22,
    sunAzimuthDeg: 235,
    sunColor: '#ffe3b3',
    sunIntensity: 2.8,
    skyTopColor: '#1d4c82',
    skyHorizonColor: '#f0b67d',
    fogColor: '#d9b58f',
    defaultWindMph: 6,
    defaultGustiness: 0.2,
  },
  morning_mist: {
    id: 'morning_mist',
    label: 'Crisp Morning Mist',
    description: 'Cool dense air, morning dew softens landing',
    airDensityKgM3: 1.255,
    turfWetness: 0.35,
    rainIntensity: 0,
    fogDensity: 0.0028,
    sunElevationDeg: 18,
    sunAzimuthDeg: 115,
    sunColor: '#fff0d6',
    sunIntensity: 2.2,
    skyTopColor: '#365e85',
    skyHorizonColor: '#cfdce3',
    fogColor: '#c2d2dc',
    defaultWindMph: 4,
    defaultGustiness: 0.12,
  },
  coastal_overcast: {
    id: 'coastal_overcast',
    label: 'Coastal Overcast',
    description: 'Diffused cloud ceiling with steady marine breeze',
    airDensityKgM3: 1.23,
    turfWetness: 0.18,
    rainIntensity: 0,
    fogDensity: 0.0018,
    sunElevationDeg: 44,
    sunAzimuthDeg: 195,
    sunColor: '#e9eff5',
    sunIntensity: 1.85,
    skyTopColor: '#5a738a',
    skyHorizonColor: '#b7c6d1',
    fogColor: '#aebec9',
    defaultWindMph: 14,
    defaultGustiness: 0.35,
  },
  rainstorm: {
    id: 'rainstorm',
    label: 'Heavy Rainstorm',
    description: 'Dense humid air, wet turf kills roll, driving rain',
    airDensityKgM3: 1.265,
    turfWetness: 0.92,
    rainIntensity: 0.85,
    fogDensity: 0.0036,
    sunElevationDeg: 35,
    sunAzimuthDeg: 210,
    sunColor: '#b7c7d6',
    sunIntensity: 1.15,
    skyTopColor: '#283645',
    skyHorizonColor: '#5d6e7d',
    fogColor: '#536473',
    defaultWindMph: 18,
    defaultGustiness: 0.55,
  },
  highland_gale: {
    id: 'highland_gale',
    label: 'Highland Gale',
    description: 'Dramatic cloud breaks and fierce swirling gusts',
    airDensityKgM3: 1.245,
    turfWetness: 0.25,
    rainIntensity: 0.12,
    fogDensity: 0.0019,
    sunElevationDeg: 28,
    sunAzimuthDeg: 260,
    sunColor: '#ffd79b',
    sunIntensity: 2.35,
    skyTopColor: '#243c59',
    skyHorizonColor: '#9fb0bd',
    fogColor: '#8d9fad',
    defaultWindMph: 26,
    defaultGustiness: 0.78,
  },
};

export const SURFACE_TO_CODE: Record<TerrainSurface, number> = {
  deep_rough: 0,
  rough: 1,
  fairway: 2,
  green: 3,
  bunker: 4,
  water: 5,
  tee: 6,
};

export const CODE_TO_SURFACE: TerrainSurface[] = [
  'deep_rough',
  'rough',
  'fairway',
  'green',
  'bunker',
  'water',
  'tee',
];

function fbm2(x: number, z: number, seed: number): number {
  const n = (px: number, pz: number, freq: number, ph: number) =>
    Math.sin(px * freq + seed + ph) * Math.cos(pz * freq * 0.93 - seed * 0.7 + ph * 1.3);
  return (
    n(x, z, 0.014, 0.2) * 0.55 +
    n(x, z, 0.031, 1.7) * 0.28 +
    n(x, z, 0.067, 3.1) * 0.17
  );
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / lenSq));
  const cx = ax + vx * t;
  const cz = az + vz * t;
  return { d: Math.hypot(px - cx, pz - cz), t };
}

interface FeatureBunker {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot?: number;
  depth?: number;
}

interface FeatureWater {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot?: number;
}

interface CourseBlueprint {
  id: string;
  name: string;
  subtitle: string;
  par: number;
  tee: { x: number; z: number };
  pin: { x: number; z: number };
  waypoints: Array<{ x: number; z: number; width: number }>;
  greenRadius: number;
  greenTilt: { x: number; z: number; ridgeAmp: number };
  teeElev: number;
  greenElev: number;
  hillAmp: number;
  seed: number;
  bunkers: FeatureBunker[];
  waters: FeatureWater[];
  obstacles: CourseObstacle[];
  defaultWeather: WeatherPreset;
  defaultWind: { speedMph: number; directionDeg: number; gustiness: number };
  stimpmeter: number;
}

function buildCourseFromBlueprint(bp: CourseBlueprint): CourseData {
  const gridSize = 129;
  const worldSize = 520; // -260..+260
  const half = worldSize / 2;
  const step = worldSize / (gridSize - 1);

  const heights = new Array<number>(gridSize * gridSize);
  const surfaces = new Array<number>(gridSize * gridSize);

  const waterLevel = -1.6;

  for (let iz = 0; iz < gridSize; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix < gridSize; ix++) {
      const x = -half + ix * step;
      const idx = iz * gridSize + ix;

      // Base rolling terrain
      let h = fbm2(x, z, bp.seed) * bp.hillAmp;

      // Elevation progression from tee to green
      const totalDz = bp.pin.z - bp.tee.z || -1;
      const prog = Math.max(0, Math.min(1, (z - bp.tee.z) / totalDz));
      h += bp.teeElev * (1 - smoothstep(0, 0.35, prog)) + bp.greenElev * smoothstep(0.45, 1.0, prog);

      // Fairway corridor check
      let minFairwayRatio = 999;
      for (let w = 0; w < bp.waypoints.length - 1; w++) {
        const a = bp.waypoints[w];
        const b = bp.waypoints[w + 1];
        const seg = distToSegment(x, z, a.x, a.z, b.x, b.z);
        const width = a.width + (b.width - a.width) * seg.t;
        const ratio = seg.d / width;
        if (ratio < minFairwayRatio) minFairwayRatio = ratio;
      }

      // Flatten tee box
      const dTee = Math.hypot(x - bp.tee.x, z - bp.tee.z);
      const teeBlend = 1 - smoothstep(4.5, 11, dTee);
      if (teeBlend > 0) {
        h = h * (1 - teeBlend) + bp.teeElev * teeBlend;
      }

      // Sculpt green complex with subtle undulation
      const dGreen = Math.hypot(x - bp.pin.x, z - bp.pin.z);
      const greenBlend = 1 - smoothstep(bp.greenRadius * 0.85, bp.greenRadius * 1.45, dGreen);
      if (greenBlend > 0) {
        const gx = x - bp.pin.x;
        const gz = z - bp.pin.z;
        const greenUndulation =
          bp.greenElev +
          gx * bp.greenTilt.x +
          gz * bp.greenTilt.z +
          Math.sin(gx * 0.24 + bp.seed) * Math.cos(gz * 0.22) * bp.greenTilt.ridgeAmp;
        h = h * (1 - greenBlend) + greenUndulation * greenBlend;
      }

      // Fairway smoothing
      if (minFairwayRatio < 1.25 && teeBlend < 0.5 && greenBlend < 0.5) {
        const fwSmooth = 1 - smoothstep(0.65, 1.25, minFairwayRatio);
        const localBase =
          bp.teeElev * (1 - smoothstep(0, 0.35, prog)) +
          bp.greenElev * smoothstep(0.45, 1.0, prog) +
          fbm2(x * 0.5, z * 0.5, bp.seed) * (bp.hillAmp * 0.35);
        h = h * (1 - fwSmooth * 0.72) + localBase * (fwSmooth * 0.72);
      }

      // Perimeter natural amphitheater ridges
      const edgeDist = Math.max(Math.abs(x) / half, Math.abs(z) / half);
      if (edgeDist > 0.78) {
        h += smoothstep(0.78, 1.0, edgeDist) * 14.5;
      }

      // Default surface classification
      let surf: TerrainSurface = 'deep_rough';
      if (dTee < 5.5) {
        surf = 'tee';
      } else if (dGreen < bp.greenRadius) {
        surf = 'green';
      } else if (minFairwayRatio < 0.88) {
        surf = 'fairway';
      } else if (minFairwayRatio < 1.32 || dGreen < bp.greenRadius * 1.55) {
        surf = 'rough';
      }

      // Bunkers (carve sand depressions)
      for (const bnk of bp.bunkers) {
        const ang = bnk.rot ?? 0;
        const dx = x - bnk.x;
        const dz = z - bnk.z;
        const lx = dx * Math.cos(ang) + dz * Math.sin(ang);
        const lz = -dx * Math.sin(ang) + dz * Math.cos(ang);
        const nd = Math.hypot(lx / bnk.rx, lz / bnk.rz);
        if (nd < 1.28) {
          const depth = bnk.depth ?? 1.45;
          if (nd < 1.0) {
            const bowl = Math.sqrt(Math.max(0, 1 - nd * nd * 0.85)) * depth;
            h -= bowl;
            surf = 'bunker';
          } else {
            // Subtle raised sand lip on pin side
            const lip = (1 - smoothstep(1.0, 1.28, nd)) * 0.45;
            h += lip;
          }
        }
      }

      // Water hazards (carve basins below water level)
      for (const wat of bp.waters) {
        const ang = wat.rot ?? 0;
        const dx = x - wat.x;
        const dz = z - wat.z;
        const lx = dx * Math.cos(ang) + dz * Math.sin(ang);
        const lz = -dx * Math.sin(ang) + dz * Math.cos(ang);
        const nd = Math.hypot(lx / wat.rx, lz / wat.rz);
        if (nd < 1.22) {
          if (nd < 0.96) {
            h = Math.min(h, waterLevel - (1 - nd) * 1.8);
            surf = 'water';
          } else {
            const shoreBlend = 1 - smoothstep(0.96, 1.22, nd);
            h = h * (1 - shoreBlend) + (waterLevel + 0.35) * shoreBlend;
            if (surf === 'fairway') surf = 'rough';
          }
        }
      }

      heights[idx] = Number(h.toFixed(3));
      surfaces[idx] = SURFACE_TO_CODE[surf];
    }
  }

  return {
    id: bp.id,
    name: bp.name,
    subtitle: bp.subtitle,
    par: bp.par,
    gridSize,
    worldSize,
    heights,
    surfaces,
    tee: bp.tee,
    pin: bp.pin,
    obstacles: bp.obstacles,
    defaultWeather: bp.defaultWeather,
    defaultWind: bp.defaultWind,
    stimpmeter: bp.stimpmeter,
  };
}

function generateTreesAroundCorridor(
  prefix: string,
  specs: Array<{ x: number; z: number; type: 'pine' | 'oak' | 'boulder'; scale?: number }>,
): CourseObstacle[] {
  return specs.map((s, i) => ({
    id: `${prefix}_${i}`,
    type: s.type,
    x: s.x,
    z: s.z,
    scale: s.scale ?? 0.95 + ((i * 37) % 30) / 100,
    rotation: ((i * 73) % 360) * (Math.PI / 180),
  }));
}

export const BUILTIN_COURSES: CourseData[] = [
  buildCourseFromBlueprint({
    id: 'pebble-ridge',
    name: 'Pebble Ridge Links',
    subtitle: 'Hole 1 · Coastal Dogleg Right · 398 yds',
    par: 4,
    tee: { x: -18, z: 185 },
    pin: { x: 34, z: -172 },
    waypoints: [
      { x: -18, z: 185, width: 12 },
      { x: -8, z: 65, width: 23 },
      { x: 16, z: -45, width: 22 },
      { x: 34, z: -172, width: 18 },
    ],
    greenRadius: 15.5,
    greenTilt: { x: -0.028, z: 0.022, ridgeAmp: 0.32 },
    teeElev: 4.5,
    greenElev: 7.2,
    hillAmp: 4.2,
    seed: 1.7,
    bunkers: [
      { x: -24, z: 10, rx: 8, rz: 12, rot: 0.25 },
      { x: 24, z: -68, rx: 9, rz: 10, rot: -0.2 },
      { x: 18, z: -158, rx: 7, rz: 9, rot: 0.4 },
      { x: 52, z: -175, rx: 6.5, rz: 10, rot: -0.1 },
    ],
    waters: [{ x: 64, z: -48, rx: 30, rz: 66, rot: 0.14 }],
    obstacles: generateTreesAroundCorridor('pr', [
      { x: -46, z: 145, type: 'pine', scale: 1.15 },
      { x: -52, z: 112, type: 'oak', scale: 1.1 },
      { x: -42, z: 75, type: 'pine', scale: 1.25 },
      { x: -48, z: 30, type: 'pine', scale: 1.05 },
      { x: -44, z: -20, type: 'oak', scale: 1.2 },
      { x: -38, z: -85, type: 'pine', scale: 1.1 },
      { x: -22, z: -140, type: 'oak', scale: 1.0 },
      { x: 24, z: 140, type: 'oak', scale: 1.15 },
      { x: 32, z: 95, type: 'pine', scale: 1.2 },
      { x: 36, z: 52, type: 'boulder', scale: 1.4 },
      { x: 62, z: -128, type: 'pine', scale: 1.25 },
      { x: 68, z: -185, type: 'oak', scale: 1.15 },
      { x: 18, z: -204, type: 'pine', scale: 1.3 },
      { x: 48, z: -202, type: 'boulder', scale: 1.2 },
    ]),
    defaultWeather: 'golden_hour',
    defaultWind: { speedMph: 8, directionDeg: 305, gustiness: 0.22 },
    stimpmeter: 11.2,
  }),
  buildCourseFromBlueprint({
    id: 'alpine-canyon',
    name: 'Alpine Pine Canyon',
    subtitle: 'Hole 2 · Dramatic -56 ft Plunge Par 3 · 186 yds',
    par: 3,
    tee: { x: 0, z: 105 },
    pin: { x: 4, z: -65 },
    waypoints: [
      { x: 0, z: 105, width: 11 },
      { x: 2, z: 15, width: 16 },
      { x: 4, z: -65, width: 17 },
    ],
    greenRadius: 14.5,
    greenTilt: { x: 0.025, z: -0.018, ridgeAmp: 0.28 },
    teeElev: 18.5,
    greenElev: 1.4,
    hillAmp: 5.5,
    seed: 4.3,
    bunkers: [
      { x: -16, z: -58, rx: 7, rz: 10, rot: -0.3 },
      { x: 21, z: -68, rx: 6.5, rz: 9, rot: 0.2 },
    ],
    waters: [
      { x: -26, z: -12, rx: 28, rz: 22, rot: -0.2 },
      { x: 26, z: -18, rx: 24, rz: 24, rot: 0.25 },
    ],
    obstacles: generateTreesAroundCorridor('ac', [
      { x: -28, z: 85, type: 'pine', scale: 1.3 },
      { x: 28, z: 82, type: 'pine', scale: 1.25 },
      { x: -34, z: 45, type: 'pine', scale: 1.4 },
      { x: 35, z: 42, type: 'pine', scale: 1.35 },
      { x: -45, z: -38, type: 'pine', scale: 1.25 },
      { x: 42, z: -48, type: 'pine', scale: 1.3 },
      { x: -22, z: -94, type: 'pine', scale: 1.35 },
      { x: 6, z: -98, type: 'pine', scale: 1.4 },
      { x: 28, z: -95, type: 'oak', scale: 1.15 },
      { x: -14, z: 16, type: 'boulder', scale: 1.5 },
      { x: 16, z: 18, type: 'boulder', scale: 1.3 },
    ]),
    defaultWeather: 'morning_mist',
    defaultWind: { speedMph: 11, directionDeg: 75, gustiness: 0.3 },
    stimpmeter: 11.8,
  }),
  buildCourseFromBlueprint({
    id: 'highland-valley',
    name: 'Highland Emerald Valley',
    subtitle: 'Hole 3 · Championship Uphill Par 5 · 485 yds',
    par: 5,
    tee: { x: 10, z: 222 },
    pin: { x: -22, z: -218 },
    waypoints: [
      { x: 10, z: 222, width: 12 },
      { x: -10, z: 92, width: 24 },
      { x: 14, z: -25, width: 23 },
      { x: -12, z: -130, width: 22 },
      { x: -22, z: -218, width: 19 },
    ],
    greenRadius: 16.5,
    greenTilt: { x: -0.02, z: 0.032, ridgeAmp: 0.38 },
    teeElev: 2.0,
    greenElev: 14.5,
    hillAmp: 5.2,
    seed: 8.1,
    bunkers: [
      { x: -34, z: 85, rx: 8, rz: 14, rot: 0.15 },
      { x: 35, z: -20, rx: 8.5, rz: 13, rot: -0.2 },
      { x: -4, z: -195, rx: 8, rz: 7, rot: 0.1 },
      { x: -42, z: -218, rx: 7, rz: 10, rot: -0.2 },
    ],
    waters: [{ x: 34, z: -122, rx: 25, rz: 36, rot: 0.3 }],
    obstacles: generateTreesAroundCorridor('hv', [
      { x: -36, z: 175, type: 'oak', scale: 1.2 },
      { x: 42, z: 165, type: 'oak', scale: 1.15 },
      { x: -46, z: 120, type: 'pine', scale: 1.2 },
      { x: 36, z: 88, type: 'oak', scale: 1.25 },
      { x: -35, z: 20, type: 'oak', scale: 1.15 },
      { x: 46, z: 28, type: 'pine', scale: 1.3 },
      { x: -45, z: -72, type: 'oak', scale: 1.2 },
      { x: -48, z: -145, type: 'pine', scale: 1.25 },
      { x: 14, z: -165, type: 'boulder', scale: 1.35 },
      { x: -18, z: -246, type: 'oak', scale: 1.25 },
      { x: -48, z: -242, type: 'pine', scale: 1.3 },
    ]),
    defaultWeather: 'highland_gale',
    defaultWind: { speedMph: 16, directionDeg: 190, gustiness: 0.55 },
    stimpmeter: 10.6,
  }),
];

/**
 * Create a blank editable custom course template
 */
export function createBlankCustomCourse(name = 'My Custom Links'): CourseData {
  return buildCourseFromBlueprint({
    id: `custom-${Date.now().toString(36)}`,
    name,
    subtitle: 'Custom Sculpted Course · Par 4 · 360 yds',
    par: 4,
    tee: { x: 0, z: 165 },
    pin: { x: 0, z: -165 },
    waypoints: [
      { x: 0, z: 165, width: 12 },
      { x: 0, z: 0, width: 22 },
      { x: 0, z: -165, width: 18 },
    ],
    greenRadius: 15,
    greenTilt: { x: 0.015, z: 0.015, ridgeAmp: 0.2 },
    teeElev: 3,
    greenElev: 5,
    hillAmp: 2.5,
    seed: Math.random() * 10,
    bunkers: [{ x: 18, z: -148, rx: 7, rz: 9, rot: 0.2 }],
    waters: [],
    obstacles: generateTreesAroundCorridor('cust', [
      { x: -36, z: 90, type: 'pine', scale: 1.1 },
      { x: 38, z: 45, type: 'oak', scale: 1.15 },
      { x: -34, z: -60, type: 'oak', scale: 1.1 },
    ]),
    defaultWeather: 'golden_hour',
    defaultWind: { speedMph: 7, directionDeg: 270, gustiness: 0.2 },
    stimpmeter: 10.8,
  });
}

/**
 * Sample continuous bilinear terrain height at world (x, z)
 */
export function sampleTerrainHeight(course: CourseData, x: number, z: number): number {
  const half = course.worldSize / 2;
  const maxIdx = course.gridSize - 1;
  const gx = ((x + half) / course.worldSize) * maxIdx;
  const gz = ((z + half) / course.worldSize) * maxIdx;

  const ix = Math.max(0, Math.min(maxIdx - 1, Math.floor(gx)));
  const iz = Math.max(0, Math.min(maxIdx - 1, Math.floor(gz)));
  const fx = Math.max(0, Math.min(1, gx - ix));
  const fz = Math.max(0, Math.min(1, gz - iz));

  const n = course.gridSize;
  const h00 = course.heights[iz * n + ix];
  const h10 = course.heights[iz * n + ix + 1];
  const h01 = course.heights[(iz + 1) * n + ix];
  const h11 = course.heights[(iz + 1) * n + ix + 1];

  const h0 = h00 + (h10 - h00) * fx;
  const h1 = h01 + (h11 - h01) * fx;
  return h0 + (h1 - h0) * fz;
}

/**
 * Sample terrain surface normal at (x, z) using central finite differences
 */
export function sampleTerrainNormal(
  course: CourseData,
  x: number,
  z: number,
): { nx: number; ny: number; nz: number } {
  const eps = 0.65;
  const hL = sampleTerrainHeight(course, x - eps, z);
  const hR = sampleTerrainHeight(course, x + eps, z);
  const hD = sampleTerrainHeight(course, x, z - eps);
  const hU = sampleTerrainHeight(course, x, z + eps);

  const dx = (hR - hL) / (2 * eps);
  const dz = (hU - hD) / (2 * eps);
  const len = Math.hypot(-dx, 1, -dz) || 1;
  return {
    nx: -dx / len,
    ny: 1 / len,
    nz: -dz / len,
  };
}

/**
 * Sample surface zone at (x, z)
 */
export function sampleSurfaceType(course: CourseData, x: number, z: number): TerrainSurface {
  const half = course.worldSize / 2;
  const maxIdx = course.gridSize - 1;
  const ix = Math.max(0, Math.min(maxIdx, Math.round(((x + half) / course.worldSize) * maxIdx)));
  const iz = Math.max(0, Math.min(maxIdx, Math.round(((z + half) / course.worldSize) * maxIdx)));
  const code = course.surfaces[iz * course.gridSize + ix] ?? 0;
  return CODE_TO_SURFACE[code] ?? 'deep_rough';
}
