export type WeatherPreset =
  | 'golden_hour'
  | 'morning_mist'
  | 'coastal_overcast'
  | 'rainstorm'
  | 'highland_gale';

export type TerrainSurface =
  | 'deep_rough'
  | 'rough'
  | 'fairway'
  | 'green'
  | 'bunker'
  | 'water'
  | 'tee';

export type ObstacleType = 'pine' | 'oak' | 'boulder' | 'bridge' | 'stake';

export interface CourseObstacle {
  id: string;
  type: ObstacleType;
  x: number;
  z: number;
  scale: number;
  rotation: number;
}

export interface WindState {
  speedMph: number; // 0 - 35 mph
  directionDeg: number; // 0 = North (+Z away from tee toward -Z? We'll define 0 deg = blowing toward -Z (downrange), 90 = +X (right), 180 = +Z (headwind), 270 = -X (left))
  gustiness: number; // 0 - 1
}

export interface WeatherParams {
  id: WeatherPreset;
  label: string;
  description: string;
  airDensityKgM3: number; // standard 1.225
  turfWetness: number; // 0 - 1 (reduces bounce/roll, adds grass sheen)
  rainIntensity: number; // 0 - 1
  fogDensity: number;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunColor: string;
  sunIntensity: number;
  skyTopColor: string;
  skyHorizonColor: string;
  fogColor: string;
  defaultWindMph: number;
  defaultGustiness: number;
}

export type ClubId =
  | '1W_BOMB'
  | '1W_PRO'
  | '1W'
  | '1W_DRAW'
  | '1W_HIGH'
  | '1W_MINI'
  | '3W'
  | '3H'
  | '4I'
  | '5I'
  | '6I'
  | '7I'
  | '8I'
  | '9I'
  | 'PW'
  | 'SW'
  | 'PT';

export interface ClubSpec {
  id: ClubId;
  name: string;
  shortName: string;
  category: 'wood' | 'hybrid' | 'iron' | 'wedge' | 'putter';
  loftDeg: number;
  clubSpeedMph: number; // Tour/scratch average swing speed
  smashFactor: number; // Ball speed / clubhead speed
  baseBackspinRpm: number;
  spinLoftFactor: number;
  forgiveness: number; // 0 - 1 (reduces mishit dispersion)
  typicalCarryYds: number;
  headStyle: 'driver' | 'wood' | 'iron' | 'wedge' | 'putter';
}

export interface SwingParameters {
  clubId: ClubId;
  powerPct: number; // 0.1 - 1.05
  timingOffset: number; // -1 (very early/closed) to +1 (very late/open), 0 = pure sweet spot
  faceAngleDeg: number; // intentional open/closed face (-8 to +8 deg)
  pathAngleDeg: number; // swing path in-to-out (+) / out-to-in (-) (-8 to +8 deg)
  loftAdjustDeg: number; // deloft (-) / add loft (+) (-4 to +6 deg)
  aimAzimuthRad: number; // 0 = -Z, positive = right (+X), negative = left (-X)
}

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  backspinRpm: number;
  sidespinRpm: number;
  isMoving: boolean;
  isAirborne: boolean;
  inCup: boolean;
  inWater: boolean;
  lie: TerrainSurface;
  lastSafeX: number;
  lastSafeZ: number;
  trail: Array<{ x: number; y: number; z: number }>;
  apexMeters: number;
  carryMeters: number;
  totalMeters: number;
  flightTime: number;
  settleTimer: number;
  groundRollTime: number;
}

export interface ShotTelemetry {
  clubId: ClubId;
  clubSpeedMph: number;
  ballSpeedMph: number;
  launchAngleDeg: number;
  backspinRpm: number;
  sidespinRpm: number;
  smashFactor: number;
  carryYards: number;
  totalYards: number;
  apexFeet: number;
  offlineYards: number;
  qualityLabel: 'Pure Strike' | 'Solid' | 'Thin' | 'Fat' | 'Toe' | 'Heel';
}

export interface CourseData {
  id: string;
  name: string;
  subtitle: string;
  par: number;
  gridSize: number; // e.g. 129
  worldSize: number; // e.g. 460 meters (-230..+230)
  heights: number[]; // length gridSize * gridSize
  surfaces: number[]; // length gridSize * gridSize (0=deep_rough, 1=rough, 2=fairway, 3=green, 4=bunker, 5=water, 6=tee)
  tee: { x: number; z: number };
  pin: { x: number; z: number };
  obstacles: CourseObstacle[];
  defaultWeather: WeatherPreset;
  defaultWind: WindState;
  stimpmeter: number; // 8.5 - 13.0
  isCustom?: boolean;
  author?: string;
}

export type CameraMode = 'follow' | 'tee_behind' | 'overhead' | 'green_read' | 'free';

export type CourseEditorTool =
  | 'raise'
  | 'lower'
  | 'smooth'
  | 'flatten'
  | 'paint_fairway'
  | 'paint_green'
  | 'paint_rough'
  | 'paint_bunker'
  | 'paint_water'
  | 'place_pine'
  | 'place_oak'
  | 'place_boulder'
  | 'place_bridge'
  | 'set_tee'
  | 'set_pin'
  | 'erase_obstacle';

export interface OmniUserPlayer {
  id: string;
  name: string;
  color: string;
  strokes: number;
  totalScore: number; // cumulative across holes
  holeScores: Record<string, number>;
  ballPos: { x: number; y: number; z: number };
  finishedHole: boolean;
  connected: boolean;
}

export interface OmniUserShotEvent {
  playerId: string;
  playerName: string;
  playerColor: string;
  holeIndex: number;
  swing: SwingParameters;
  startPos: { x: number; y: number; z: number };
  wind: WindState;
  weather: WeatherPreset;
  telemetry: ShotTelemetry;
  endPos: { x: number; y: number; z: number };
  endLie: TerrainSurface;
  inCup: boolean;
  inWater: boolean;
  strokesAfter: number;
}

export interface OmniUserChatMessage {
  id: string;
  sender: string;
  color: string;
  text: string;
  timestamp: number;
}

export interface OmniUserRoomState {
  code: string;
  hostId: string;
  courseIds: string[];
  currentHoleIndex: number;
  activePlayerId: string;
  weather: WeatherPreset;
  wind: WindState;
  players: OmniUserPlayer[];
  status: 'lobby' | 'playing' | 'finished';
  chat: OmniUserChatMessage[];
}
