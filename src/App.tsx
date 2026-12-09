import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Trophy, X } from 'lucide-react';
import {
  BallState,
  CameraMode,
  CourseData,
  CourseEditorTool,
  OmniUserRoomState,
  OmniUserShotEvent,
  ShotTelemetry,
  SwingParameters,
  WeatherPreset,
  WindState,
} from './types/golf';
import { getClubById, recommendClub } from './engine/clubs';
import {
  BUILTIN_COURSES,
  createBlankCustomCourse,
  sampleSurfaceType,
  sampleTerrainHeight,
  WEATHER_PRESETS,
} from './engine/courses';
import {
  computeLaunchFromSwing,
  metersToFeet,
  metersToYards,
  stepBallPhysics,
} from './engine/physics';
import { golfAudio } from './engine/audio';
import { OmniUserClient } from './engine/omniTransport';
import { ActiveSwingAnim, GolfViewport } from './components/GolfViewport';
import { TopHud } from './components/TopHud';
import { SwingDock } from './components/SwingDock';
import { CourseEditorPanel } from './components/CourseEditorPanel';
import { OmniUserModal } from './components/OmniUserModal';

const STORAGE_KEY_CUSTOM_COURSES = 'glof_custom_courses_v1';

function scoreTerm(strokes: number, par: number): string {
  if (strokes === 1) return 'Hole-in-One!';
  const diff = strokes - par;
  if (diff <= -3) return 'Albatross!';
  if (diff === -2) return 'Eagle!';
  if (diff === -1) return 'Birdie!';
  if (diff === 0) return 'Par';
  if (diff === 1) return 'Bogey';
  if (diff === 2) return 'Double Bogey';
  return `+${diff}`;
}

function makeInitialBall(course: CourseData): BallState {
  const y = sampleTerrainHeight(course, course.tee.x, course.tee.z);
  return {
    x: course.tee.x,
    y,
    z: course.tee.z,
    vx: 0,
    vy: 0,
    vz: 0,
    backspinRpm: 0,
    sidespinRpm: 0,
    isMoving: false,
    isAirborne: false,
    inCup: false,
    inWater: false,
    lie: 'tee',
    lastSafeX: course.tee.x,
    lastSafeZ: course.tee.z,
    trail: [],
    apexMeters: 0,
    carryMeters: 0,
    totalMeters: 0,
    flightTime: 0,
    settleTimer: 0,
    groundRollTime: 0,
  };
}

export default function App() {
  // Courses (built-in + custom from localStorage & server)
  const [customCourses, setCustomCourses] = useState<CourseData[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CUSTOM_COURSES);
      return raw ? (JSON.parse(raw) as CourseData[]) : [];
    } catch {
      return [];
    }
  });

  const allCourses = useMemo(
    () => [...BUILTIN_COURSES, ...customCourses],
    [customCourses],
  );

  const [activeCourseId, setActiveCourseId] = useState<string>(BUILTIN_COURSES[0].id);
  const activeCourse = useMemo(
    () => allCourses.find((c) => c.id === activeCourseId) ?? BUILTIN_COURSES[0],
    [allCourses, activeCourseId],
  );

  // Environment state
  const [weather, setWeather] = useState<WeatherPreset>(activeCourse.defaultWeather);
  const [wind, setWind] = useState<WindState>(activeCourse.defaultWind);
  const [muted, setMuted] = useState(false);

  // Gameplay state
  const ballRef = useRef<BallState>(makeInitialBall(activeCourse));
  const swingAnimRef = useRef<ActiveSwingAnim | null>(null);
  const [strokes, setStrokes] = useState(0);
  const [soloScores, setSoloScores] = useState<Record<string, number>>({});
  const [ballMovingUi, setBallMovingUi] = useState(false);
  const [ballMotionState, setBallMotionState] = useState<'idle' | 'airborne' | 'rolling'>('idle');
  const [ballHudMetrics, setBallHudMetrics] = useState({
    distYards: metersToYards(
      Math.hypot(
        activeCourse.pin.x - activeCourse.tee.x,
        activeCourse.pin.z - activeCourse.tee.z,
      ),
    ),
    elevFeet: metersToFeet(
      sampleTerrainHeight(activeCourse, activeCourse.pin.x, activeCourse.pin.z) -
        sampleTerrainHeight(activeCourse, activeCourse.tee.x, activeCourse.tee.z),
    ),
    lie: 'tee' as BallState['lie'],
  });

  const [lastTelemetry, setLastTelemetry] = useState<ShotTelemetry | null>(null);
  const [holeCompleteBanner, setHoleCompleteBanner] = useState<{
    strokes: number;
    par: number;
    label: string;
  } | null>(null);
  const [hazardNotice, setHazardNotice] = useState<string | null>(null);

  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');
  const [showGreenGrid, setShowGreenGrid] = useState(false);
  const [swingPhase, setSwingPhase] = useState<'idle' | 'power_up' | 'timing_down'>('idle');
  const [powerCursor, setPowerCursor] = useState(0);
  const [timingCursor, setTimingCursor] = useState(0);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);

  const swingMeterRef = useRef({
    phase: 'idle' as 'idle' | 'power_up' | 'timing_down',
    power: 0,
    timing: 0,
    dir: 1,
  });

  const [swingParams, setSwingParams] = useState<SwingParameters>(() => ({
    clubId: '1W',
    powerPct: 1.0,
    timingOffset: 0,
    faceAngleDeg: 0,
    pathAngleDeg: 0,
    loftAdjustDeg: 0,
    aimAzimuthRad: Math.atan2(
      activeCourse.pin.x - activeCourse.tee.x,
      -(activeCourse.pin.z - activeCourse.tee.z),
    ),
  }));

  // Course Editor state
  const [isEditorMode, setIsEditorMode] = useState(false);
  const [editorCourse, setEditorCourse] = useState<CourseData | null>(null);
  const [editorTool, setEditorTool] = useState<CourseEditorTool>('raise');
  const [editorBrushRadius, setEditorBrushRadius] = useState(14);
  const [editorBrushStrength, setEditorBrushStrength] = useState(1.1);

  // Scorecard & OmniUser Mode state
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [omniModalOpen, setOmniModalOpen] = useState(false);
  const [omniRoom, setOmniRoom] = useState<OmniUserRoomState | null>(null);
  const [localPlayerId, setLocalPlayerId] = useState<string | undefined>(undefined);
  const [omniError, setOmniError] = useState<string | null>(null);
  const [omniConnecting, setOmniConnecting] = useState(false);
  const omniClientRef = useRef<OmniUserClient | null>(null);
  const localPlayerIdRef = useRef<string | undefined>(undefined);
  const allCoursesRef = useRef<CourseData[]>(allCourses);
  allCoursesRef.current = allCourses;
  const activeCourseRef = useRef<CourseData>(activeCourse);
  activeCourseRef.current = activeCourse;

  // Sync custom courses with server on mount
  useEffect(() => {
    fetch('/api/courses')
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) return [];
        return r.json();
      })
      .then((serverCourses: CourseData[]) => {
        if (!Array.isArray(serverCourses) || serverCourses.length === 0) return;
        setCustomCourses((prev) => {
          const map = new Map(prev.map((c) => [c.id, c]));
          serverCourses.forEach((sc) => map.set(sc.id, sc));
          return Array.from(map.values());
        });
      })
      .catch(() => {});
  }, []);

  // Save custom courses to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CUSTOM_COURSES, JSON.stringify(customCourses));
    } catch {
      // ignore quota errors
    }
  }, [customCourses]);

  // Ambient wind/rain sound update
  useEffect(() => {
    golfAudio.updateAmbient(wind.speedMph, weather);
  }, [wind.speedMph, weather]);

  const displayedCourse = isEditorMode && editorCourse ? editorCourse : activeCourse;

  // Reset ball to tee when switching course
  const resetToCourseTee = useCallback(
    (c: CourseData, keepWeatherWind = false) => {
      const b = makeInitialBall(c);
      ballRef.current = b;
      setStrokes(0);
      setBallMovingUi(false);
      setHoleCompleteBanner(null);
      setHazardNotice(null);
      setLastTelemetry(null);
      if (!keepWeatherWind) {
        setWeather(c.defaultWeather);
        setWind({ ...c.defaultWind });
      }
      const aimRad = Math.atan2(c.pin.x - c.tee.x, -(c.pin.z - c.tee.z));
      const distYds = metersToYards(Math.hypot(c.pin.x - c.tee.x, c.pin.z - c.tee.z));
      const elevFt = metersToFeet(
        sampleTerrainHeight(c, c.pin.x, c.pin.z) - sampleTerrainHeight(c, c.tee.x, c.tee.z),
      );
      setBallHudMetrics({ distYards: distYds, elevFeet: elevFt, lie: 'tee' });
      setSwingParams((prev) => ({
        ...prev,
        clubId: recommendClub(distYds, 'tee'),
        aimAzimuthRad: aimRad,
        faceAngleDeg: 0,
        pathAngleDeg: 0,
        loftAdjustDeg: 0,
      }));
      setCameraMode('follow');
      setShowGreenGrid(false);
    },
    [],
  );

  const handleSelectCourse = useCallback(
    (courseId: string) => {
      const found = allCourses.find((c) => c.id === courseId);
      if (!found) return;
      setActiveCourseId(found.id);
      setIsEditorMode(false);
      resetToCourseTee(found);
    },
    [allCourses, resetToCourseTee],
  );

  // Connect resilient OmniUser transport (WebSocket primary + automatic HTTP/SSE fallback)
  const ensureOmniClient = useCallback(async (): Promise<OmniUserClient> => {
    setOmniError(null);
    if (omniClientRef.current && omniClientRef.current.isConnected()) {
      return omniClientRef.current;
    }

    if (omniClientRef.current) {
      omniClientRef.current.close();
      omniClientRef.current = null;
    }

    const client = new OmniUserClient({
      onMessage: (msg) => {
        if (msg.type === 'error') {
          setOmniError(String(msg.message || 'OmniUser error'));
        } else if (msg.type === 'joined') {
          const pid = String(msg.playerId || '');
          localPlayerIdRef.current = pid;
          setLocalPlayerId(pid);
          const r = msg.room as OmniUserRoomState;
          setOmniRoom(r);
          setOmniError(null);
          const cid = r.courseIds[r.currentHoleIndex];
          const c = allCoursesRef.current.find((x) => x.id === cid) ?? BUILTIN_COURSES[0];
          setActiveCourseId(c.id);
          resetToCourseTee(c, true);
          setWeather(r.weather);
          setWind(r.wind);
        } else if (msg.type === 'room_state') {
          const r = msg.room as OmniUserRoomState;
          setOmniRoom((prev) => {
            if (prev && prev.currentHoleIndex !== r.currentHoleIndex) {
              const cid = r.courseIds[r.currentHoleIndex];
              const c = allCoursesRef.current.find((x) => x.id === cid) ?? BUILTIN_COURSES[0];
              setActiveCourseId(c.id);
              resetToCourseTee(c, true);
            }
            return r;
          });
          setWeather(r.weather);
          setWind(r.wind);
        } else if (msg.type === 'shot_event') {
          const shot = msg.shot as OmniUserShotEvent;
          // If a remote OmniUser player shot, animate their ball live in 3D!
          if (shot.playerId !== localPlayerIdRef.current) {
            const startLie = sampleSurfaceType(
              activeCourseRef.current,
              shot.startPos.x,
              shot.startPos.z,
            );
            const launch = computeLaunchFromSwing(shot.swing, startLie, shot.weather);
            ballRef.current = {
              x: shot.startPos.x,
              y: shot.startPos.y,
              z: shot.startPos.z,
              vx: launch.vx,
              vy: launch.vy,
              vz: launch.vz,
              backspinRpm: launch.backspinRpm,
              sidespinRpm: launch.sidespinRpm,
              isMoving: true,
              isAirborne: shot.swing.clubId !== 'PT',
              inCup: false,
              inWater: false,
              lie: startLie,
              lastSafeX: shot.startPos.x,
              lastSafeZ: shot.startPos.z,
              trail: [{ ...shot.startPos }],
              apexMeters: 0,
              carryMeters: 0,
              totalMeters: 0,
              flightTime: 0,
              settleTimer: 0,
              groundRollTime: 0,
            };
            setBallMovingUi(true);
            setBallMotionState(shot.swing.clubId === 'PT' ? 'rolling' : 'airborne');
            golfAudio.playStrike(
              shot.swing.clubId,
              shot.swing.powerPct,
              shot.swing.timingOffset,
            );
          }
        }
      },
      onDisconnect: () => {
        // Automatic recovery on next send or leave cleanup
      },
    });

    omniClientRef.current = client;
    setOmniConnecting(true);
    try {
      await client.connect();
      setOmniError(null);
      return client;
    } catch (err) {
      omniClientRef.current = null;
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Unable to connect to OmniUser server.';
      setOmniError(message);
      throw err;
    } finally {
      setOmniConnecting(false);
    }
  }, [resetToCourseTee]);

  useEffect(() => {
    return () => {
      omniClientRef.current?.close();
      omniClientRef.current = null;
    };
  }, []);

  // Ref to track current shot origin & telemetry during live physics flight
  const activeShotRef = useRef<{
    swing: SwingParameters;
    startPos: { x: number; y: number; z: number };
    partialTelemetry: Omit<
      ShotTelemetry,
      'carryYards' | 'totalYards' | 'apexFeet' | 'offlineYards'
    >;
    isLocalShot: boolean;
  } | null>(null);

  // Execute Swing (plays 3D club swing animation, then strikes ball at impact)
  const handleExecuteSwing = useCallback(
    (powerPct: number, timingOffset: number) => {
      if (ballRef.current.isMoving || isEditorMode) return;
      if (omniRoom && omniRoom.activePlayerId !== localPlayerId) return;

      const finalSwing: SwingParameters = {
        ...swingParams,
        powerPct,
        timingOffset,
      };

      const startPos = {
        x: ballRef.current.x,
        y: ballRef.current.y,
        z: ballRef.current.z,
      };
      const startLie = ballRef.current.lie;
      const launch = computeLaunchFromSwing(finalSwing, startLie, weather);

      setHazardNotice(null);
      setHoleCompleteBanner(null);

      swingAnimRef.current = {
        active: true,
        elapsed: 0,
        duration: finalSwing.clubId === 'PT' ? 0.52 : 0.72,
        powerPct,
        impactFired: false,
        onImpact: () => {
          golfAudio.playStrike(finalSwing.clubId, powerPct, timingOffset);
          activeShotRef.current = {
            swing: finalSwing,
            startPos,
            partialTelemetry: launch.telemetry,
            isLocalShot: true,
          };
          ballRef.current = {
            ...ballRef.current,
            vx: launch.vx,
            vy: launch.vy,
            vz: launch.vz,
            backspinRpm: launch.backspinRpm,
            sidespinRpm: launch.sidespinRpm,
            isMoving: true,
            isAirborne: finalSwing.clubId !== 'PT',
            inCup: false,
            inWater: false,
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
          setBallMovingUi(true);
          setBallMotionState(finalSwing.clubId === 'PT' ? 'rolling' : 'airborne');
          if (!omniRoom) {
            setStrokes((s) => s + 1);
          }
        },
      };
    },
    [isEditorMode, localPlayerId, omniRoom, swingParams, weather],
  );

  // Swing meter loop & trigger handler
  useEffect(() => {
    if (swingPhase === 'idle') return;
    let raf = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const m = swingMeterRef.current;

      if (m.phase === 'power_up') {
        m.power += m.dir * dt * 1.15;
        if (m.power >= 1.04) {
          m.power = 1.04;
          m.dir = -1;
        } else if (m.power <= 0.15 && m.dir < 0) {
          m.phase = 'idle';
          m.power = 0;
          swingMeterRef.current = m;
          setSwingPhase('idle');
          setPowerCursor(0);
          return;
        }
        setPowerCursor(m.power);
      } else if (m.phase === 'timing_down') {
        m.timing -= dt * 1.55;
        if (m.timing <= -0.35) {
          const pwr = Math.max(0.2, Math.min(1.04, m.power));
          const err = Math.max(-1, Math.min(1, m.timing * 2.5));
          m.phase = 'idle';
          swingMeterRef.current = m;
          setSwingPhase('idle');
          handleExecuteSwing(pwr, err);
          return;
        }
        setTimingCursor(m.timing);
      }
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [swingPhase, handleExecuteSwing]);

  const handleTriggerSwing = useCallback(() => {
    if (ballRef.current.isMoving || isEditorMode) return;
    if (omniRoom && omniRoom.activePlayerId !== localPlayerId) return;

    const m = swingMeterRef.current;
    if (m.phase === 'idle') {
      m.phase = 'power_up';
      m.power = 0.08;
      m.dir = 1;
      swingMeterRef.current = m;
      setPowerCursor(0.08);
      setSwingPhase('power_up');
    } else if (m.phase === 'power_up') {
      m.phase = 'timing_down';
      m.timing = m.power;
      swingMeterRef.current = m;
      setTimingCursor(m.power);
      setSwingPhase('timing_down');
    } else if (m.phase === 'timing_down') {
      const pwr = Math.max(0.15, Math.min(1.04, m.power));
      const timingError = Math.max(-1, Math.min(1, m.timing * 3.1));
      m.phase = 'idle';
      swingMeterRef.current = m;
      setSwingPhase('idle');
      handleExecuteSwing(pwr, timingError);
    }
  }, [isEditorMode, localPlayerId, omniRoom, handleExecuteSwing]);

  // Frame-by-frame physics stepper called by GolfViewport's animation loop
  const lastStepTimeRef = useRef<number>(performance.now());
  const handleBallPositionTick = useCallback(
    (ball: BallState) => {
      const now = performance.now();
      const dt = Math.min(0.04, (now - lastStepTimeRef.current) / 1000);
      lastStepTimeRef.current = now;

      if (!ball.isMoving) return;

      stepBallPhysics(ball, displayedCourse, wind, weather, dt, (evt) => {
        if (evt === 'bounce') golfAudio.playBounce();
        else if (evt === 'bunker') golfAudio.playBunker();
        else if (evt === 'water') golfAudio.playWater();
        else if (evt === 'cup') golfAudio.playCupDrop();
      });

      if (ball.isMoving) {
        setBallMotionState(ball.isAirborne ? 'airborne' : 'rolling');
      }

      // Check if ball just came to rest
      if (!ball.isMoving) {
        setBallMovingUi(false);
        setBallMotionState('idle');

        const activeShot = activeShotRef.current;
        let finishedTelemetry: ShotTelemetry | null = null;
        if (activeShot) {
          const dx = ball.x - activeShot.startPos.x;
          const dz = ball.z - activeShot.startPos.z;
          const aimDirX = Math.sin(activeShot.swing.aimAzimuthRad);
          const aimDirZ = -Math.cos(activeShot.swing.aimAzimuthRad);
          const offlineMeters = dx * -aimDirZ + dz * aimDirX;

          finishedTelemetry = {
            ...activeShot.partialTelemetry,
            carryYards: metersToYards(ball.carryMeters || ball.totalMeters),
            totalYards: metersToYards(ball.totalMeters),
            apexFeet: metersToFeet(ball.apexMeters),
            offlineYards: metersToYards(offlineMeters),
          };
          setLastTelemetry(finishedTelemetry);
        }

        // Water hazard penalty drop
        const hitWater = ball.inWater;
        if (hitWater) {
          const dropX = ball.lastSafeX;
          const dropZ = ball.lastSafeZ;
          const dropY = sampleTerrainHeight(displayedCourse, dropX, dropZ);
          ball.x = dropX;
          ball.y = dropY;
          ball.z = dropZ;
          ball.lie = sampleSurfaceType(displayedCourse, dropX, dropZ);
          ball.inWater = false;
          if (!omniRoom) {
            setStrokes((s) => s + 1);
          }
          setHazardNotice('Water Hazard · +1 Penalty Stroke · Dropped at previous lie');
        }

        // Send authoritative OmniUser shot event if this was our local shot
        if (activeShot?.isLocalShot && omniRoom && omniClientRef.current && finishedTelemetry) {
          const shotPayload: OmniUserShotEvent = {
            playerId: localPlayerId || '',
            playerName: '',
            playerColor: '',
            holeIndex: omniRoom.currentHoleIndex,
            swing: activeShot.swing,
            startPos: activeShot.startPos,
            wind,
            weather,
            telemetry: finishedTelemetry,
            endPos: { x: ball.x, y: ball.y, z: ball.z },
            endLie: ball.lie,
            inCup: ball.inCup,
            inWater: hitWater,
            strokesAfter: strokes + 1,
          };
          omniClientRef.current.send({ type: 'submit_shot', shot: shotPayload }).catch(() => {
            setOmniError('Failed to sync shot with OmniUser server.');
          });
        }
        activeShotRef.current = null;

        // If OmniUser mode and next player's turn, sync ball position to active player's lie
        if (ball.inCup && !omniRoom) {
          setStrokes((currentStrokes) => {
            setSoloScores((prev) => ({
              ...prev,
              [displayedCourse.id]: currentStrokes,
            }));
            setHoleCompleteBanner({
              strokes: currentStrokes,
              par: displayedCourse.par,
              label: scoreTerm(currentStrokes, displayedCourse.par),
            });
            return currentStrokes;
          });
        }

        // Recompute distance to pin, elevation delta, auto-aim, and club recommendation
        const distM = Math.hypot(
          displayedCourse.pin.x - ball.x,
          displayedCourse.pin.z - ball.z,
        );
        const distYds = metersToYards(distM);
        const pinY = sampleTerrainHeight(
          displayedCourse,
          displayedCourse.pin.x,
          displayedCourse.pin.z,
        );
        const elevFt = metersToFeet(pinY - ball.y);
        setBallHudMetrics({ distYards: distYds, elevFeet: elevFt, lie: ball.lie });

        if (!ball.inCup) {
          const newAim = Math.atan2(
            displayedCourse.pin.x - ball.x,
            -(displayedCourse.pin.z - ball.z),
          );
          const recClub = recommendClub(distYds, ball.lie);
          setSwingParams((prev) => ({
            ...prev,
            clubId: recClub,
            aimAzimuthRad: newAim,
            faceAngleDeg: 0,
            pathAngleDeg: 0,
            loftAdjustDeg: 0,
          }));
          if (ball.lie === 'green') {
            setCameraMode('green_read');
            setShowGreenGrid(true);
          } else {
            setCameraMode('follow');
          }
        }
      }
    },
    [displayedCourse, localPlayerId, omniRoom, strokes, weather, wind],
  );

  // Keep local ball synced with active OmniUser player's ball position between turns
  useEffect(() => {
    if (!omniRoom || ballRef.current.isMoving) return;
    const activeP = omniRoom.players.find((p) => p.id === omniRoom.activePlayerId);
    if (!activeP) return;
    const y = sampleTerrainHeight(activeCourse, activeP.ballPos.x, activeP.ballPos.z);
    const lie = sampleSurfaceType(activeCourse, activeP.ballPos.x, activeP.ballPos.z);
    ballRef.current = {
      ...makeInitialBall(activeCourse),
      x: activeP.ballPos.x,
      y,
      z: activeP.ballPos.z,
      lie,
      lastSafeX: activeP.ballPos.x,
      lastSafeZ: activeP.ballPos.z,
    };
    const myPlayer = omniRoom.players.find((p) => p.id === localPlayerId);
    if (myPlayer) setStrokes(myPlayer.strokes);

    const distYds = metersToYards(
      Math.hypot(activeCourse.pin.x - activeP.ballPos.x, activeCourse.pin.z - activeP.ballPos.z),
    );
    const elevFt = metersToFeet(
      sampleTerrainHeight(activeCourse, activeCourse.pin.x, activeCourse.pin.z) - y,
    );
    setBallHudMetrics({ distYards: distYds, elevFeet: elevFt, lie });
    setSwingParams((prev) => ({
      ...prev,
      clubId: recommendClub(distYds, lie),
      aimAzimuthRad: Math.atan2(
        activeCourse.pin.x - activeP.ballPos.x,
        -(activeCourse.pin.z - activeP.ballPos.z),
      ),
    }));
  }, [omniRoom, activeCourse, localPlayerId]);

  const recommendedClubId = useMemo(
    () => recommendClub(ballHudMetrics.distYards, ballHudMetrics.lie),
    [ballHudMetrics.distYards, ballHudMetrics.lie],
  );

  // Course Editor Handlers
  const handleToggleEditor = () => {
    if (isEditorMode) {
      setIsEditorMode(false);
      resetToCourseTee(activeCourse);
    } else {
      if (omniRoom) return; // Exit OmniUser room first to edit
      const base = activeCourse.isCustom
        ? { ...activeCourse }
        : createBlankCustomCourse(`${activeCourse.name} Remix`);
      setEditorCourse(base);
      setIsEditorMode(true);
    }
  };

  const handleSaveEditorCourse = async () => {
    if (!editorCourse) return;
    const distYds = metersToYards(
      Math.hypot(
        editorCourse.pin.x - editorCourse.tee.x,
        editorCourse.pin.z - editorCourse.tee.z,
      ),
    );
    const finalized: CourseData = {
      ...editorCourse,
      isCustom: true,
      subtitle: `Custom Course · Par ${editorCourse.par} · ${distYds} yds`,
    };
    setEditorCourse(finalized);
    setCustomCourses((prev) => {
      const exists = prev.some((c) => c.id === finalized.id);
      return exists
        ? prev.map((c) => (c.id === finalized.id ? finalized : c))
        : [...prev, finalized];
    });
    setActiveCourseId(finalized.id);
    try {
      await fetch('/api/courses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(finalized),
      });
    } catch {
      // localStorage fallback already persisted
    }
  };

  const handlePlayEditedCourse = async () => {
    await handleSaveEditorCourse();
    setIsEditorMode(false);
    if (editorCourse) {
      resetToCourseTee(editorCourse);
    }
  };

  const handleDeleteCustomCourse = async () => {
    if (!editorCourse || !editorCourse.isCustom) return;
    const idToDelete = editorCourse.id;
    setCustomCourses((prev) => prev.filter((c) => c.id !== idToDelete));
    setIsEditorMode(false);
    setActiveCourseId(BUILTIN_COURSES[0].id);
    resetToCourseTee(BUILTIN_COURSES[0]);
    fetch(`/api/courses/${idToDelete}`, { method: 'DELETE' }).catch(() => {});
  };

  const nextHoleCourse = useMemo(() => {
    const idx = allCourses.findIndex((c) => c.id === activeCourse.id);
    return allCourses[(idx + 1) % allCourses.length];
  }, [allCourses, activeCourse.id]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950">
      {/* Full-viewport 3D WebGL Canvas */}
      <GolfViewport
        course={displayedCourse}
        ballRef={ballRef}
        swingParams={swingParams}
        weather={weather}
        wind={wind}
        cameraMode={cameraMode}
        showGreenGrid={showGreenGrid}
        isEditorMode={isEditorMode}
        editorTool={editorTool}
        editorBrushRadius={editorBrushRadius}
        editorBrushStrength={editorBrushStrength}
        onCourseMutate={setEditorCourse}
        onAimChange={(az) =>
          setSwingParams((prev) => ({ ...prev, aimAzimuthRad: az }))
        }
        swingAnimRef={swingAnimRef}
        omniPlayers={omniRoom?.players}
        localPlayerId={localPlayerId}
        onBallPositionTick={handleBallPositionTick}
        onTriggerSwing={handleTriggerSwing}
      />

      {/* Top HUD */}
      <TopHud
        course={displayedCourse}
        allCourses={allCourses}
        strokes={strokes}
        distanceToPinYards={ballHudMetrics.distYards}
        elevationDeltaFeet={ballHudMetrics.elevFeet}
        lie={ballHudMetrics.lie}
        wind={wind}
        weather={weather}
        lastTelemetry={lastTelemetry}
        muted={muted}
        isEditorMode={isEditorMode}
        omniRoom={omniRoom}
        localPlayerId={localPlayerId}
        onSelectCourse={handleSelectCourse}
        onWeatherChange={setWeather}
        onWindChange={setWind}
        onToggleMute={() => {
          const next = !muted;
          setMuted(next);
          golfAudio.setMuted(next);
        }}
        onToggleEditor={handleToggleEditor}
        onOpenOmniUser={() => setOmniModalOpen(true)}
        onOpenScorecard={() => setScorecardOpen(true)}
        onResetHole={() => resetToCourseTee(activeCourse)}
      />

      {/* Hazard Notification */}
      {hazardNotice && (
        <div className="pointer-events-none fixed left-1/2 top-28 z-20 -translate-x-1/2 rounded-xl border border-amber-400/40 bg-slate-950/92 px-4 py-2 text-xs font-semibold text-amber-300 shadow-lg">
          {hazardNotice}
        </div>
      )}

      {/* Hole Complete Celebration Banner */}
      {holeCompleteBanner && !isEditorMode && (
        <div className="fixed left-1/2 top-32 z-30 -translate-x-1/2 rounded-2xl border border-emerald-400/40 bg-slate-950/95 px-8 py-6 text-center shadow-2xl">
          <div className="text-xs font-semibold text-emerald-400">Hole Complete</div>
          <div className="mt-1 font-display text-3xl font-bold text-white">
            {holeCompleteBanner.label}
          </div>
          <div className="mt-1 text-sm text-slate-300 font-mono-tabular">
            {holeCompleteBanner.strokes} Strokes · Par {holeCompleteBanner.par}
          </div>
          <div className="mt-4 flex items-center justify-center gap-3">
            <button
              onClick={() => resetToCourseTee(activeCourse)}
              className="rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
            >
              Replay Hole
            </button>
            <button
              onClick={() => handleSelectCourse(nextHoleCourse.id)}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 cursor-pointer"
            >
              Next: {nextHoleCourse.name}
            </button>
          </div>
        </div>
      )}

      {/* Bottom Controls: Active Play SwingDock OR Course Editor Sculpting Panel */}
      {isEditorMode && editorCourse ? (
        <CourseEditorPanel
          course={editorCourse}
          tool={editorTool}
          brushRadius={editorBrushRadius}
          brushStrength={editorBrushStrength}
          onToolChange={setEditorTool}
          onBrushRadiusChange={setEditorBrushRadius}
          onBrushStrengthChange={setEditorBrushStrength}
          onCourseMetaChange={(partial) =>
            setEditorCourse((prev) => (prev ? { ...prev, ...partial } : prev))
          }
          onNewBlankCourse={() => {
            const blank = createBlankCustomCourse(`Custom Links ${customCourses.length + 1}`);
            setEditorCourse(blank);
          }}
          onSaveCourse={handleSaveEditorCourse}
          onPlayCourse={handlePlayEditedCourse}
          onDeleteCourse={handleDeleteCustomCourse}
        />
      ) : (
        <SwingDock
          swingParams={swingParams}
          recommendedClubId={recommendedClubId}
          cameraMode={cameraMode}
          showGreenGrid={showGreenGrid}
          isBallMoving={ballMovingUi}
          ballMotionState={ballMotionState}
          isTurnLocked={Boolean(omniRoom && omniRoom.activePlayerId !== localPlayerId)}
          swingPhase={swingPhase}
          powerCursor={powerCursor}
          timingCursor={timingCursor}
          collapsed={controlsCollapsed}
          onChangeParams={(next) => {
            setSwingParams(next);
            const c = getClubById(next.clubId);
            if (c.id === 'PT' && ballHudMetrics.lie === 'green') {
              setCameraMode('green_read');
            }
          }}
          onCameraChange={setCameraMode}
          onToggleGreenGrid={() => setShowGreenGrid((v) => !v)}
          onTriggerSwing={handleTriggerSwing}
          onToggleCollapse={() => setControlsCollapsed((v) => !v)}
        />
      )}

      {/* OmniUser Mode Modal */}
      <OmniUserModal
        isOpen={omniModalOpen}
        onClose={() => setOmniModalOpen(false)}
        room={omniRoom}
        localPlayerId={localPlayerId}
        allCourses={allCourses}
        errorMsg={omniError}
        isConnecting={omniConnecting}
        onCreateRoom={async (playerName, courseIds) => {
          try {
            const client = await ensureOmniClient();
            await client.send({ type: 'create_room', playerName, courseIds });
          } catch {
            // error already shown
          }
        }}
        onJoinRoom={async (code, playerName) => {
          try {
            const client = await ensureOmniClient();
            await client.send({ type: 'join_room', code, playerName });
          } catch {
            // error already shown
          }
        }}
        onUpdateCourses={(courseIds) => {
          omniClientRef.current?.send({ type: 'update_settings', courseIds }).catch(() => {});
        }}
        onStartRound={() => {
          omniClientRef.current?.send({ type: 'start_round' }).catch(() => {});
        }}
        onSendChat={(text) => {
          omniClientRef.current?.send({ type: 'chat', text }).catch(() => {});
        }}
        onLeaveRoom={() => {
          omniClientRef.current?.close();
          omniClientRef.current = null;
          localPlayerIdRef.current = undefined;
          setOmniRoom(null);
          setLocalPlayerId(undefined);
          setOmniError(null);
          resetToCourseTee(activeCourse);
        }}
      />

      {/* Scorecard Modal */}
      {scorecardOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-white/15 bg-slate-950 p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Trophy className="h-5 w-5 text-amber-400" />
                <h2 className="font-display text-lg font-bold text-white">
                  {omniRoom ? `OmniUser Scorecard · Room ${omniRoom.code}` : 'Glof Scorecard'}
                </h2>
              </div>
              <button
                onClick={() => setScorecardOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {omniRoom ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs font-mono-tabular">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3 font-sans">Player</th>
                      {omniRoom.courseIds.map((cid, idx) => (
                        <th key={cid} className="py-2 px-2 text-center">
                          H{idx + 1}
                        </th>
                      ))}
                      <th className="py-2 pl-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {omniRoom.players.map((p) => (
                      <tr key={p.id} className="border-b border-white/5 text-slate-200">
                        <td className="py-2.5 pr-3 font-sans font-semibold flex items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: p.color }}
                          />
                          {p.name}
                        </td>
                        {omniRoom.courseIds.map((cid) => (
                          <td key={cid} className="py-2.5 px-2 text-center">
                            {p.holeScores[cid] ?? '-'}
                          </td>
                        ))}
                        <td className="py-2.5 pl-3 text-right font-bold text-emerald-400">
                          {p.totalScore}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {allCourses.map((c) => {
                  const s = soloScores[c.id];
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl bg-white/5 px-4 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-white">{c.name}</div>
                        <div className="text-slate-400">Par {c.par}</div>
                      </div>
                      <div className="font-mono-tabular text-sm font-bold text-emerald-400">
                        {s ? `${s} (${scoreTerm(s, c.par)})` : 'Not Played'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
