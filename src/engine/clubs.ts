import { ClubId, ClubSpec, TerrainSurface } from '../types/golf';

export const CLUB_BAG: ClubSpec[] = [
  {
    id: '1W',
    name: 'Driver 10.5°',
    shortName: '1W',
    category: 'wood',
    loftDeg: 10.5,
    clubSpeedMph: 112,
    smashFactor: 1.48,
    baseBackspinRpm: 2550,
    spinLoftFactor: 185,
    forgiveness: 0.78,
    typicalCarryYds: 274,
    headStyle: 'driver',
  },
  {
    id: '3W',
    name: '3-Wood 15°',
    shortName: '3W',
    category: 'wood',
    loftDeg: 15.0,
    clubSpeedMph: 105,
    smashFactor: 1.44,
    baseBackspinRpm: 3500,
    spinLoftFactor: 210,
    forgiveness: 0.74,
    typicalCarryYds: 242,
    headStyle: 'wood',
  },
  {
    id: '3H',
    name: '3-Hybrid 19°',
    shortName: '3H',
    category: 'hybrid',
    loftDeg: 19.0,
    clubSpeedMph: 98,
    smashFactor: 1.41,
    baseBackspinRpm: 4300,
    spinLoftFactor: 230,
    forgiveness: 0.82,
    typicalCarryYds: 215,
    headStyle: 'wood',
  },
  {
    id: '4I',
    name: '4-Iron',
    shortName: '4I',
    category: 'iron',
    loftDeg: 23.0,
    clubSpeedMph: 94,
    smashFactor: 1.38,
    baseBackspinRpm: 4950,
    spinLoftFactor: 250,
    forgiveness: 0.72,
    typicalCarryYds: 198,
    headStyle: 'iron',
  },
  {
    id: '5I',
    name: '5-Iron',
    shortName: '5I',
    category: 'iron',
    loftDeg: 26.5,
    clubSpeedMph: 91,
    smashFactor: 1.36,
    baseBackspinRpm: 5600,
    spinLoftFactor: 265,
    forgiveness: 0.76,
    typicalCarryYds: 185,
    headStyle: 'iron',
  },
  {
    id: '6I',
    name: '6-Iron',
    shortName: '6I',
    category: 'iron',
    loftDeg: 30.0,
    clubSpeedMph: 88,
    smashFactor: 1.34,
    baseBackspinRpm: 6350,
    spinLoftFactor: 280,
    forgiveness: 0.80,
    typicalCarryYds: 171,
    headStyle: 'iron',
  },
  {
    id: '7I',
    name: '7-Iron',
    shortName: '7I',
    category: 'iron',
    loftDeg: 34.0,
    clubSpeedMph: 85,
    smashFactor: 1.32,
    baseBackspinRpm: 7100,
    spinLoftFactor: 295,
    forgiveness: 0.84,
    typicalCarryYds: 157,
    headStyle: 'iron',
  },
  {
    id: '8I',
    name: '8-Iron',
    shortName: '8I',
    category: 'iron',
    loftDeg: 38.0,
    clubSpeedMph: 82,
    smashFactor: 1.29,
    baseBackspinRpm: 7900,
    spinLoftFactor: 310,
    forgiveness: 0.87,
    typicalCarryYds: 143,
    headStyle: 'iron',
  },
  {
    id: '9I',
    name: '9-Iron',
    shortName: '9I',
    category: 'iron',
    loftDeg: 42.5,
    clubSpeedMph: 79,
    smashFactor: 1.25,
    baseBackspinRpm: 8650,
    spinLoftFactor: 325,
    forgiveness: 0.89,
    typicalCarryYds: 129,
    headStyle: 'iron',
  },
  {
    id: 'PW',
    name: 'Pitching Wedge 46°',
    shortName: 'PW',
    category: 'wedge',
    loftDeg: 46.5,
    clubSpeedMph: 76,
    smashFactor: 1.21,
    baseBackspinRpm: 9400,
    spinLoftFactor: 340,
    forgiveness: 0.91,
    typicalCarryYds: 116,
    headStyle: 'wedge',
  },
  {
    id: 'SW',
    name: 'Sand Wedge 56°',
    shortName: 'SW',
    category: 'wedge',
    loftDeg: 56.0,
    clubSpeedMph: 70,
    smashFactor: 1.13,
    baseBackspinRpm: 10600,
    spinLoftFactor: 360,
    forgiveness: 0.90,
    typicalCarryYds: 86,
    headStyle: 'wedge',
  },
  {
    id: 'PT',
    name: 'Blade Putter',
    shortName: 'PT',
    category: 'putter',
    loftDeg: 3.5,
    clubSpeedMph: 14,
    smashFactor: 1.40,
    baseBackspinRpm: 350,
    spinLoftFactor: 40,
    forgiveness: 0.96,
    typicalCarryYds: 25,
    headStyle: 'putter',
  },
];

export function getClubById(id: ClubId): ClubSpec {
  return CLUB_BAG.find((c) => c.id === id) ?? CLUB_BAG[0];
}

export function recommendClub(distanceYards: number, lie: TerrainSurface): ClubId {
  if (lie === 'green') return 'PT';
  if (lie === 'bunker' && distanceYards < 95) return 'SW';
  if (distanceYards <= 18) return 'SW';

  // Adjust effective target yardage for lie penalty
  const lieScale =
    lie === 'deep_rough' ? 0.78 : lie === 'rough' ? 0.90 : lie === 'bunker' ? 0.70 : 1.0;
  const effectiveNeeded = distanceYards / lieScale;

  for (let i = 0; i < CLUB_BAG.length - 1; i++) {
    const club = CLUB_BAG[i];
    if (club.id === '1W' && lie !== 'tee') continue;
    if (effectiveNeeded >= club.typicalCarryYds * 0.94) {
      return club.id;
    }
  }
  return 'SW';
}

export const LIE_MODIFIERS: Record<
  TerrainSurface,
  {
    label: string;
    speedMultiplier: number;
    spinMultiplier: number;
    launchAddDeg: number;
    bounceRestitution: number;
    rollDrag: number;
    grassDrag: number;
  }
> = {
  tee: {
    label: 'Tee Box',
    speedMultiplier: 1.02,
    spinMultiplier: 1.0,
    launchAddDeg: 0.4,
    bounceRestitution: 0.50,
    rollDrag: 1.35,
    grassDrag: 0.08,
  },
  fairway: {
    label: 'Fairway',
    speedMultiplier: 1.0,
    spinMultiplier: 1.0,
    launchAddDeg: 0,
    bounceRestitution: 0.54,
    rollDrag: 1.45,
    grassDrag: 0.11,
  },
  green: {
    label: 'Putting Green',
    speedMultiplier: 1.0,
    spinMultiplier: 1.15,
    launchAddDeg: 0,
    bounceRestitution: 0.46,
    rollDrag: 0.62,
    grassDrag: 0.03,
  },
  rough: {
    label: 'First Cut Rough',
    speedMultiplier: 0.89,
    spinMultiplier: 0.78,
    launchAddDeg: 1.8,
    bounceRestitution: 0.28,
    rollDrag: 3.85,
    grassDrag: 0.45,
  },
  deep_rough: {
    label: 'Heavy Rough',
    speedMultiplier: 0.75,
    spinMultiplier: 0.62,
    launchAddDeg: 3.4,
    bounceRestitution: 0.16,
    rollDrag: 7.40,
    grassDrag: 0.88,
  },
  bunker: {
    label: 'Sand Bunker',
    speedMultiplier: 0.66,
    spinMultiplier: 1.18,
    launchAddDeg: 6.0,
    bounceRestitution: 0.04,
    rollDrag: 11.8,
    grassDrag: 1.25,
  },
  water: {
    label: 'Water Hazard',
    speedMultiplier: 0.5,
    spinMultiplier: 0.5,
    launchAddDeg: 0,
    bounceRestitution: 0.05,
    rollDrag: 15.0,
    grassDrag: 2.0,
  },
};
