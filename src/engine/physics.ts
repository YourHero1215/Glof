import {
  BallState,
  CourseData,
  ShotTelemetry,
  SwingParameters,
  TerrainSurface,
  WeatherPreset,
  WindState,
} from '../types/golf';
import { getClubById, LIE_MODIFIERS } from './clubs';
import {
  sampleSurfaceType,
  sampleTerrainHeight,
  sampleTerrainNormal,
  WEATHER_PRESETS,
} from './courses';

const GRAVITY = 9.81; // m/s^2
const BALL_MASS = 0.04593; // kg (45.93g USGA limit)
const BALL_RADIUS = 0.021335; // m (42.67mm diameter)
const BALL_AREA = Math.PI * BALL_RADIUS * BALL_RADIUS;
const MPH_TO_MS = 0.44704;
const MS_TO_MPH = 2.23694;
const METERS_TO_YARDS = 1.09361;
const METERS_TO_FEET = 3.28084;
const CUP_CAPTURE_RADIUS = 0.135; // realistic playability capture radius (m)
const CUP_LIP_RADIUS = 0.21;

export interface LaunchComputation {
  vx: number;
  vy: number;
  vz: number;
  backspinRpm: number;
  sidespinRpm: number;
  telemetry: Omit<ShotTelemetry, 'carryYards' | 'totalYards' | 'apexFeet' | 'offlineYards'>;
}

/**
 * Computes realistic launch vector, spin rates, and strike quality from club + swing mechanics + lie
 */
export function computeLaunchFromSwing(
  swing: SwingParameters,
  lie: TerrainSurface,
  weatherId: WeatherPreset,
): LaunchComputation {
  const club = getClubById(swing.clubId);
  const lieMod = LIE_MODIFIERS[lie];
  const weather = WEATHER_PRESETS[weatherId];

  // Timing error (-1..+1): 0 is pure center contact; off-center loses smash factor and opens/closes face
  const absTiming = Math.abs(swing.timingOffset);
  const effectiveMiss = absTiming * (1 - club.forgiveness * 0.48);

  // Quality label
  let qualityLabel: ShotTelemetry['qualityLabel'] = 'Pure Strike';
  if (absTiming > 0.62) {
    qualityLabel = swing.timingOffset < 0 ? 'Heel' : 'Toe';
  } else if (absTiming > 0.34) {
    qualityLabel = swing.timingOffset < 0 ? 'Fat' : 'Thin';
  } else if (absTiming > 0.14) {
    qualityLabel = 'Solid';
  }

  // Putting uses calibrated green-speed scaling
  if (club.id === 'PT') {
    // Max putt ~38m (~125 ft) at 100% power
    const puttSpeedMs = Math.max(0.4, swing.powerPct * 11.2 * (1 - effectiveMiss * 0.18));
    const faceErrRad =
      ((swing.faceAngleDeg + swing.timingOffset * 2.8) * Math.PI) / 180;
    const dir = swing.aimAzimuthRad + faceErrRad;
    const launchRad = (club.loftDeg * Math.PI) / 180;

    return {
      vx: Math.sin(dir) * Math.cos(launchRad) * puttSpeedMs,
      vy: Math.sin(launchRad) * puttSpeedMs,
      vz: -Math.cos(dir) * Math.cos(launchRad) * puttSpeedMs,
      backspinRpm: 150,
      sidespinRpm: 0,
      telemetry: {
        clubId: club.id,
        clubSpeedMph: Number((puttSpeedMs * MS_TO_MPH * 0.72).toFixed(1)),
        ballSpeedMph: Number((puttSpeedMs * MS_TO_MPH).toFixed(1)),
        launchAngleDeg: club.loftDeg,
        backspinRpm: 150,
        sidespinRpm: 0,
        smashFactor: club.smashFactor,
        qualityLabel,
      },
    };
  }

  // Wetness slightly reduces ball speed due to water between face & ball (flyer/slip)
  const wetSpeedFactor = 1 - weather.turfWetness * (lie === 'fairway' || lie === 'rough' ? 0.035 : 0);

  const clubSpeedMph = club.clubSpeedMph * (0.38 + 0.62 * swing.powerPct);
  const smashPenalty = 1 - effectiveMiss * 0.22;
  const effectiveSmash = club.smashFactor * smashPenalty * lieMod.speedMultiplier * wetSpeedFactor;
  const ballSpeedMph = clubSpeedMph * effectiveSmash;
  const ballSpeedMs = ballSpeedMph * MPH_TO_MS;

  // Dynamic loft and launch angle
  const dynamicLoft = Math.max(
    4,
    club.loftDeg + swing.loftAdjustDeg + lieMod.launchAddDeg + (swing.timingOffset > 0.35 ? -1.5 : 0),
  );
  // Launch angle is typically ~78-88% of dynamic loft depending on club speed & spin-loft
  const launchAngleDeg = Math.max(
    4.5,
    Math.min(58, dynamicLoft * (club.category === 'wood' ? 0.96 : 0.84)),
  );
  const launchRad = (launchAngleDeg * Math.PI) / 180;

  // Face & path -> D-plane start line (75% face, 25% path) + spin axis tilt
  const timingFaceErrDeg = swing.timingOffset * (club.category === 'wood' ? 6.5 : 4.8);
  const totalFaceDeg = swing.faceAngleDeg + timingFaceErrDeg;
  const startLineDeg = totalFaceDeg * 0.75 + swing.pathAngleDeg * 0.25;
  const faceToPathDeg = totalFaceDeg - swing.pathAngleDeg; // positive = fade/slice spin, negative = draw/hook spin

  const azimuth = swing.aimAzimuthRad + (startLineDeg * Math.PI) / 180;

  // Spin rates
  const powerSpinScale = 0.65 + 0.35 * swing.powerPct;
  const backspinRpm = Math.max(
    1100,
    (club.baseBackspinRpm + swing.loftAdjustDeg * club.spinLoftFactor) *
      powerSpinScale *
      lieMod.spinMultiplier,
  );
  // Sidespin from face-to-path differential (positive sidespin = curves right / fade-slice)
  const sidespinRpm = faceToPathDeg * (club.category === 'wood' ? 290 : 210) * powerSpinScale;

  const horiz = Math.cos(launchRad) * ballSpeedMs;
  return {
    vx: Math.sin(azimuth) * horiz,
    vy: Math.sin(launchRad) * ballSpeedMs,
    vz: -Math.cos(azimuth) * horiz,
    backspinRpm: Math.round(backspinRpm),
    sidespinRpm: Math.round(sidespinRpm),
    telemetry: {
      clubId: club.id,
      clubSpeedMph: Number(clubSpeedMph.toFixed(1)),
      ballSpeedMph: Number(ballSpeedMph.toFixed(1)),
      launchAngleDeg: Number(launchAngleDeg.toFixed(1)),
      backspinRpm: Math.round(backspinRpm),
      sidespinRpm: Math.round(sidespinRpm),
      smashFactor: Number(effectiveSmash.toFixed(2)),
      qualityLabel,
    },
  };
}

/**
 * Computes instantaneous 3D wind vector in m/s with altitude shear & natural gusts
 */
export function getWindVectorMs(wind: WindState, heightAboveGround: number, simTime: number): { wx: number; wz: number } {
  const dirRad = (wind.directionDeg * Math.PI) / 180;
  // Wind direction: 0 = blowing toward -Z (downrange), 90 = +X, 180 = +Z, 270 = -X
  const baseMs = wind.speedMph * MPH_TO_MS;
  // Boundary-layer wind shear: lighter near grass, stronger at apex
  const altitudeFactor = 0.68 + 0.45 * Math.min(1.3, Math.pow(Math.max(0.2, heightAboveGround) / 18, 0.25));
  const gust =
    1 +
    wind.gustiness *
      0.28 *
      (Math.sin(simTime * 1.4) * 0.6 + Math.cos(simTime * 2.9 + 1.1) * 0.4);
  const spd = baseMs * altitudeFactor * gust;
  return {
    wx: Math.sin(dirRad) * spd,
    wz: -Math.cos(dirRad) * spd,
  };
}

/**
 * Advances ball physics by dt seconds using sub-stepped 6-DOF integration
 */
export function stepBallPhysics(
  ball: BallState,
  course: CourseData,
  wind: WindState,
  weatherId: WeatherPreset,
  dt: number,
  onEvent?: (evt: 'bounce' | 'water' | 'cup' | 'tree' | 'bunker') => void,
): void {
  if (!ball.isMoving) return;

  const weather = WEATHER_PRESETS[weatherId];
  const subSteps = 8;
  const hDt = Math.min(dt, 0.04) / subSteps;

  for (let step = 0; step < subSteps; step++) {
    if (!ball.isMoving) break;

    ball.flightTime += hDt;
    const terrainY = sampleTerrainHeight(course, ball.x, ball.z);
    const heightAboveGround = Math.max(0, ball.y - terrainY);
    const surface = sampleSurfaceType(course, ball.x, ball.z);
    ball.lie = surface;

    if (ball.isAirborne) {
      // Wind relative velocity
      const wv = getWindVectorMs(wind, heightAboveGround, ball.flightTime);
      const rvx = ball.vx - wv.wx;
      const rvy = ball.vy;
      const rvz = ball.vz - wv.wz;
      const speed = Math.hypot(rvx, rvy, rvz);

      if (speed > 0.05) {
        // Spin decay (rad/s)
        const omegaBack = (ball.backspinRpm * 2 * Math.PI) / 60;
        const omegaSide = (ball.sidespinRpm * 2 * Math.PI) / 60;
        const totalOmega = Math.hypot(omegaBack, omegaSide);
        const spinParam = Math.min(0.45, (totalOmega * BALL_RADIUS) / speed);

        // Dimpled golf ball drag & lift coefficients (calibrated to TrackMan ballistics)
        const cd = 0.215 + 0.19 * spinParam + (speed < 24 ? 0.07 : 0);
        const cl = 0.04 + 0.34 * Math.pow(spinParam, 0.85);

        const q = 0.5 * weather.airDensityKgM3 * BALL_AREA * speed;
        // Drag opposes relative velocity
        const fdx = -q * cd * rvx;
        const fdy = -q * cd * rvy;
        const fdz = -q * cd * rvz;

        // Horizontal heading unit vector perpendicular to flight
        const horizSpeed = Math.hypot(rvx, rvz) || 1;
        const rightX = -rvz / horizSpeed; // right of velocity vector
        const rightZ = rvx / horizSpeed;

        // Backspin lift vector (perp to velocity in vertical plane)
        const backRatio = totalOmega > 1 ? omegaBack / totalOmega : 0;
        const sideRatio = totalOmega > 1 ? omegaSide / totalOmega : 0;

        // Magnus lift: lifts upward + tilts back slightly against velocity
        const liftMag = q * cl * speed;
        const liftUp = liftMag * backRatio * 0.92;
        const liftBack = -liftMag * backRatio * (rvy / speed) * 0.35;
        // Sidespin Magnus: curves right (positive sidespin) or left (negative)
        const curveLat = liftMag * sideRatio;

        const ax = (fdx + (rvx / horizSpeed) * liftBack + rightX * curveLat) / BALL_MASS;
        const ay = (fdy + liftUp) / BALL_MASS - GRAVITY;
        const az = (fdz + (rvz / horizSpeed) * liftBack + rightZ * curveLat) / BALL_MASS;

        ball.vx += ax * hDt;
        ball.vy += ay * hDt;
        ball.vz += az * hDt;

        // Spin decay
        ball.backspinRpm *= Math.exp(-0.075 * hDt);
        ball.sidespinRpm *= Math.exp(-0.08 * hDt);
      } else {
        ball.vy -= GRAVITY * hDt;
      }

      ball.x += ball.vx * hDt;
      ball.y += ball.vy * hDt;
      ball.z += ball.vz * hDt;

      // Track apex
      const relApex = ball.y - terrainY;
      if (relApex > ball.apexMeters) ball.apexMeters = relApex;

      // Obstacle collisions (trees & boulders)
      for (const obs of course.obstacles) {
        if (obs.type === 'bridge' || obs.type === 'stake') continue;
        const obsBaseY = sampleTerrainHeight(course, obs.x, obs.z);
        const dx = ball.x - obs.x;
        const dz = ball.z - obs.z;
        const dHoriz = Math.hypot(dx, dz);

        if (obs.type === 'boulder') {
          const rad = 1.65 * obs.scale;
          if (dHoriz < rad && ball.y < obsBaseY + rad * 1.15) {
            const nx = dx / (dHoriz || 1);
            const nz = dz / (dHoriz || 1);
            const vn = ball.vx * nx + ball.vz * nz;
            if (vn < 0) {
              ball.vx = (ball.vx - 1.6 * vn * nx) * 0.65;
              ball.vz = (ball.vz - 1.6 * vn * nz) * 0.65;
              ball.vy = Math.abs(ball.vy) * 0.45 + 1.5;
              ball.x = obs.x + nx * (rad + 0.08);
              ball.z = obs.z + nz * (rad + 0.08);
              onEvent?.('tree');
            }
          }
        } else {
          // Tree trunk + canopy deflection
          const trunkRad = 0.45 * obs.scale;
          const treeHeight = (obs.type === 'pine' ? 11.5 : 10.0) * obs.scale;
          const canopyRad = (obs.type === 'pine' ? 2.8 : 3.6) * obs.scale;
          if (dHoriz < trunkRad && ball.y < obsBaseY + treeHeight * 0.72) {
            const nx = dx / (dHoriz || 1);
            const nz = dz / (dHoriz || 1);
            const vn = ball.vx * nx + ball.vz * nz;
            if (vn < 0) {
              ball.vx = (ball.vx - 1.7 * vn * nx) * 0.55;
              ball.vz = (ball.vz - 1.7 * vn * nz) * 0.55;
              ball.x = obs.x + nx * (trunkRad + 0.08);
              ball.z = obs.z + nz * (trunkRad + 0.08);
              onEvent?.('tree');
            }
          } else if (
            dHoriz < canopyRad &&
            ball.y > obsBaseY + treeHeight * 0.32 &&
            ball.y < obsBaseY + treeHeight
          ) {
            // Leaves absorb energy and deflect ball slightly
            const damp = Math.exp(-3.5 * hDt);
            ball.vx *= damp;
            ball.vz *= damp;
            ball.vy *= damp;
            if (Math.random() < 0.06) onEvent?.('tree');
          }
        }
      }

      // Ground impact check
      const newTerrainY = sampleTerrainHeight(course, ball.x, ball.z);
      if (ball.y <= newTerrainY + 0.03) {
        const hitSurf = sampleSurfaceType(course, ball.x, ball.z);
        ball.lie = hitSurf;

        if (hitSurf === 'water') {
          ball.y = -1.6;
          ball.vx = 0;
          ball.vy = 0;
          ball.vz = 0;
          ball.isMoving = false;
          ball.isAirborne = false;
          ball.inWater = true;
          onEvent?.('water');
          return;
        }

        const normal = sampleTerrainNormal(course, ball.x, ball.z);
        const vn = ball.vx * normal.nx + ball.vy * normal.ny + ball.vz * normal.nz;

        // Record carry on first ground contact
        if (ball.carryMeters === 0) {
          ball.carryMeters = Math.hypot(
            ball.x - ball.lastSafeX,
            ball.z - ball.lastSafeZ,
          );
        }

        if (vn < 0) {
          const lieMod = LIE_MODIFIERS[hitSurf];
          const horizImpactSpd = Math.hypot(ball.vx, ball.vz);
          const descentAngleRad = Math.atan2(Math.abs(vn), Math.max(0.1, horizImpactSpd));
          // Steep landings (wedges/high irons) compress into turf with much lower vertical bounce
          const steepDamp = Math.max(0.32, 1 - Math.max(0, (descentAngleRad - 0.55) * 0.95));
          // Wet turf further softens bounce restitution
          const restitution =
            lieMod.bounceRestitution * steepDamp * (1 - weather.turfWetness * 0.38);

          if (hitSurf === 'bunker') {
            onEvent?.('bunker');
            ball.y = newTerrainY;
            // Sand absorbs nearly all momentum; slight trickle if hitting steep bunker wall
            ball.vx *= 0.11;
            ball.vz *= 0.11;
            ball.vy = 0;
            ball.isAirborne = false;
            ball.backspinRpm = 0;
            ball.sidespinRpm = 0;
            continue;
          }

          // Reflect velocity against terrain normal (downhill kicks forward/low, uphill kicks high/short)
          const rvx = ball.vx - (1 + restitution) * vn * normal.nx;
          const rvy = ball.vy - (1 + restitution) * vn * normal.ny;
          const rvz = ball.vz - (1 + restitution) * vn * normal.nz;

          // Tangential friction: thick grass & wedge backspin absorb forward skid
          const surfaceImpactGrab =
            hitSurf === 'deep_rough'
              ? 0.56
              : hitSurf === 'rough'
                ? 0.38
                : 0.14;
          const spinCheck =
            hitSurf === 'green' || hitSurf === 'fairway'
              ? Math.min(0.65, (ball.backspinRpm / 11000) * 0.60)
              : 0.12;
          const tangKeep = Math.max(
            0.12,
            (1 - Math.min(0.82, surfaceImpactGrab + spinCheck)) *
              (1 - weather.turfWetness * 0.22),
          );

          ball.vx = rvx * tangKeep;
          ball.vz = rvz * tangKeep;
          ball.vy = rvy;
          ball.y = newTerrainY + 0.025;
          ball.backspinRpm *= 0.32;
          ball.sidespinRpm *= 0.45;

          const bounceNormalSpeed =
            ball.vx * normal.nx + ball.vy * normal.ny + ball.vz * normal.nz;
          const horizSpd = Math.hypot(ball.vx, ball.vz);

          // Transition to rolling once vertical bounce diminishes
          if (bounceNormalSpeed < 1.25 || Math.abs(ball.vy) < 1.15 || horizSpd < 1.0) {
            // Project velocity smoothly onto terrain tangent plane
            const dotN = ball.vx * normal.nx + ball.vy * normal.ny + ball.vz * normal.nz;
            ball.vx -= dotN * normal.nx;
            ball.vz -= dotN * normal.nz;
            ball.vy = 0;
            ball.y = newTerrainY;
            ball.isAirborne = false;
          } else {
            onEvent?.('bounce');
          }
        } else if (ball.y <= newTerrainY + 0.008 && Math.abs(ball.vy) < 1.2) {
          // Skimming a downward slope: transition cleanly to ground rolling
          ball.y = newTerrainY;
          ball.vy = 0;
          ball.isAirborne = false;
        }
      }
    } else {
      // Ground rolling, grass/sand drag, downhill slope acceleration & putting physics
      ball.groundRollTime += hDt;
      const hitSurf = sampleSurfaceType(course, ball.x, ball.z);
      ball.lie = hitSurf;

      if (hitSurf === 'water') {
        ball.y = -1.6;
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        ball.isMoving = false;
        ball.inWater = true;
        onEvent?.('water');
        return;
      }

      // Ground-level obstacle collisions (tree trunks & boulders)
      for (const obs of course.obstacles) {
        if (obs.type === 'bridge' || obs.type === 'stake') continue;
        const dx = ball.x - obs.x;
        const dz = ball.z - obs.z;
        const dHoriz = Math.hypot(dx, dz);
        const rad = obs.type === 'boulder' ? 1.6 * obs.scale : 0.45 * obs.scale;
        if (dHoriz < rad) {
          const nx = dx / (dHoriz || 1);
          const nz = dz / (dHoriz || 1);
          const vn = ball.vx * nx + ball.vz * nz;
          if (vn < 0) {
            ball.vx = (ball.vx - 1.65 * vn * nx) * 0.58;
            ball.vz = (ball.vz - 1.65 * vn * nz) * 0.58;
            ball.x = obs.x + nx * (rad + 0.06);
            ball.z = obs.z + nz * (rad + 0.06);
            onEvent?.('tree');
          }
        }
      }

      const normal = sampleTerrainNormal(course, ball.x, ball.z);
      // Gravitational slope acceleration along terrain gradient (m/s^2)
      const slopeAx = GRAVITY * normal.nx * normal.ny;
      const slopeAz = GRAVITY * normal.nz * normal.ny;
      const slopeMag = Math.hypot(slopeAx, slopeAz);

      // Surface rolling resistance & viscous grass/sand drag
      const lieMod = LIE_MODIFIERS[hitSurf];
      let baseRollingDecel = lieMod.rollDrag;
      if (hitSurf === 'green') {
        // Higher stimpmeter = faster green (less rolling friction)
        baseRollingDecel = (10.5 / course.stimpmeter) * 0.62 * (1 + weather.turfWetness * 0.45);
      } else if (hitSurf === 'fairway' || hitSurf === 'tee') {
        baseRollingDecel *= 1 + weather.turfWetness * 0.48;
      } else if (hitSurf === 'rough' || hitSurf === 'deep_rough') {
        baseRollingDecel *= 1 + weather.turfWetness * 0.25;
      }

      // Static grip threshold: grass blades & sand grains hold the ball against mild slopes
      const staticThreshold = baseRollingDecel * 1.15;
      const currentSpeed = Math.hypot(ball.vx, ball.vz);

      if (currentSpeed < 0.09 && slopeMag <= staticThreshold) {
        // Ball has settled cleanly on turf/sand/green
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        ball.isMoving = false;
        break;
      }

      // Apply downhill slope gravity
      ball.vx += slopeAx * hDt;
      ball.vz += slopeAz * hDt;

      // Apply kinetic rolling resistance + speed-proportional grass blade drag
      const speed = Math.hypot(ball.vx, ball.vz);
      const totalDecel = baseRollingDecel + lieMod.grassDrag * speed;
      if (speed > 0.0001) {
        const drop = Math.min(speed, totalDecel * hDt);
        const scale = (speed - drop) / speed;
        ball.vx *= scale;
        ball.vz *= scale;
      }

      ball.x += ball.vx * hDt;
      ball.z += ball.vz * hDt;
      ball.y = sampleTerrainHeight(course, ball.x, ball.z);

      const postSpeed = Math.hypot(ball.vx, ball.vz);

      // Cup capture & lip-out check
      const dxPin = ball.x - course.pin.x;
      const dzPin = ball.z - course.pin.z;
      const distPin = Math.hypot(dxPin, dzPin);

      if (distPin < CUP_CAPTURE_RADIUS && postSpeed < 3.6) {
        ball.x = course.pin.x;
        ball.z = course.pin.z;
        ball.y = sampleTerrainHeight(course, course.pin.x, course.pin.z) - 0.06;
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        ball.isMoving = false;
        ball.inCup = true;
        onEvent?.('cup');
        return;
      } else if (distPin < CUP_LIP_RADIUS && postSpeed >= 3.6 && postSpeed < 6.5) {
        // Realistic lip-out deflection around the cup edge
        const nx = dxPin / (distPin || 1);
        const nz = dzPin / (distPin || 1);
        ball.vx = (ball.vx - nz * 1.1) * 0.68;
        ball.vz = (ball.vz + nx * 1.1) * 0.68;
      }

      // Track low-speed settling so tiny micro-oscillations on uneven bowls always settle cleanly
      if (postSpeed < 0.14) {
        ball.settleTimer += hDt;
      } else {
        ball.settleTimer = 0;
      }

      if (
        (postSpeed < 0.08 && slopeMag <= staticThreshold) ||
        ball.settleTimer > 0.35 ||
        ball.groundRollTime > 12.0
      ) {
        ball.vx = 0;
        ball.vy = 0;
        ball.vz = 0;
        ball.isMoving = false;
      }
    }

    // Clamp to playable world bounds
    const bound = course.worldSize / 2 - 4;
    if (Math.abs(ball.x) > bound || Math.abs(ball.z) > bound) {
      ball.x = Math.max(-bound, Math.min(bound, ball.x));
      ball.z = Math.max(-bound, Math.min(bound, ball.z));
      ball.vx = 0;
      ball.vy = 0;
      ball.vz = 0;
      ball.isMoving = false;
      ball.isAirborne = false;
    }
  }

  // Record sparse flight trail points for tracer ribbon
  const lastTrail = ball.trail[ball.trail.length - 1];
  if (
    !lastTrail ||
    Math.hypot(ball.x - lastTrail.x, ball.y - lastTrail.y, ball.z - lastTrail.z) > 0.75
  ) {
    ball.trail.push({ x: ball.x, y: ball.y, z: ball.z });
  }

  ball.totalMeters = Math.hypot(ball.x - ball.lastSafeX, ball.z - ball.lastSafeZ);
}

/**
 * Generates an initial aim arc preview (short directional tracer showing club launch/shape without spoiling exact wind carry)
 */
export function generateAimArcPreview(
  startPos: { x: number; y: number; z: number },
  swing: SwingParameters,
  lie: TerrainSurface,
  weatherId: WeatherPreset,
  course: CourseData,
): Array<{ x: number; y: number; z: number }> {
  const launch = computeLaunchFromSwing(
    { ...swing, timingOffset: 0 },
    lie,
    weatherId,
  );
  const pts: Array<{ x: number; y: number; z: number }> = [{ ...startPos }];

  if (swing.clubId === 'PT') {
    // Putting line preview (first 6 meters along ground)
    let px = startPos.x;
    let pz = startPos.z;
    const spd = Math.hypot(launch.vx, launch.vz) || 1;
    const dx = launch.vx / spd;
    const dz = launch.vz / spd;
    const maxLen = Math.min(12, spd * 1.4);
    for (let d = 0.5; d <= maxLen; d += 0.6) {
      px = startPos.x + dx * d;
      pz = startPos.z + dz * d;
      const py = sampleTerrainHeight(course, px, pz) + 0.04;
      pts.push({ x: px, y: py, z: pz });
    }
    return pts;
  }

  // Initial flight arc preview (first ~1.6 seconds of trajectory)
  let x = startPos.x;
  let y = startPos.y;
  let z = startPos.z;
  let vx = launch.vx;
  let vy = launch.vy;
  let vz = launch.vz;
  const stepDt = 0.08;
  for (let i = 0; i < 20; i++) {
    vy -= GRAVITY * stepDt;
    x += vx * stepDt;
    y += vy * stepDt;
    z += vz * stepDt;
    const ty = sampleTerrainHeight(course, x, z);
    if (y < ty) break;
    pts.push({ x, y, z });
  }
  return pts;
}

export function metersToYards(m: number): number {
  return Math.round(m * METERS_TO_YARDS);
}

export function metersToFeet(m: number): number {
  return Math.round(m * METERS_TO_FEET);
}

/**
 * Deterministic full shot simulation used for server/OmniUser authoritative shot validation
 */
export function simulateFullShot(
  startPos: { x: number; y: number; z: number },
  swing: SwingParameters,
  course: CourseData,
  wind: WindState,
  weatherId: WeatherPreset,
): {
  endPos: { x: number; y: number; z: number };
  endLie: TerrainSurface;
  inCup: boolean;
  inWater: boolean;
  telemetry: ShotTelemetry;
} {
  const startLie = sampleSurfaceType(course, startPos.x, startPos.z);
  const launch = computeLaunchFromSwing(swing, startLie, weatherId);
  const ball: BallState = {
    x: startPos.x,
    y: startPos.y,
    z: startPos.z,
    vx: launch.vx,
    vy: launch.vy,
    vz: launch.vz,
    backspinRpm: launch.backspinRpm,
    sidespinRpm: launch.sidespinRpm,
    isMoving: true,
    isAirborne: swing.clubId !== 'PT',
    inCup: false,
    inWater: false,
    lie: startLie,
    lastSafeX: startPos.x,
    lastSafeZ: startPos.z,
    trail: [{ ...startPos }],
    apexMeters: 0,
    carryMeters: 0,
    totalMeters: 0,
    flightTime: 0,
    settleTimer: 0,
    groundRollTime: 0,
  };

  let guard = 0;
  while (ball.isMoving && guard < 1500) {
    stepBallPhysics(ball, course, wind, weatherId, 0.02);
    guard++;
  }

  const dx = ball.x - startPos.x;
  const dz = ball.z - startPos.z;
  const aimDirX = Math.sin(swing.aimAzimuthRad);
  const aimDirZ = -Math.cos(swing.aimAzimuthRad);
  const offlineMeters = dx * -aimDirZ + dz * aimDirX;

  return {
    endPos: { x: ball.x, y: ball.y, z: ball.z },
    endLie: ball.lie,
    inCup: ball.inCup,
    inWater: ball.inWater,
    telemetry: {
      ...launch.telemetry,
      carryYards: metersToYards(ball.carryMeters || ball.totalMeters),
      totalYards: metersToYards(ball.totalMeters),
      apexFeet: metersToFeet(ball.apexMeters),
      offlineYards: metersToYards(offlineMeters),
    },
  };
}
