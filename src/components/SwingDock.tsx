import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Grid,
  SlidersHorizontal,
} from 'lucide-react';
import { CLUB_BAG, getClubById } from '../engine/clubs';
import { CameraMode, ClubId, SwingParameters } from '../types/golf';

interface SwingDockProps {
  swingParams: SwingParameters;
  recommendedClubId: ClubId;
  cameraMode: CameraMode;
  showGreenGrid: boolean;
  isBallMoving: boolean;
  ballMotionState: 'idle' | 'airborne' | 'rolling';
  isTurnLocked: boolean;
  onChangeParams: (next: SwingParameters) => void;
  onCameraChange: (mode: CameraMode) => void;
  onToggleGreenGrid: () => void;
  onExecuteSwing: (powerPct: number, timingOffset: number) => void;
}

type MeterPhase = 'idle' | 'power_up' | 'timing_down';

export const SwingDock: React.FC<SwingDockProps> = ({
  swingParams,
  recommendedClubId,
  cameraMode,
  showGreenGrid,
  isBallMoving,
  ballMotionState,
  isTurnLocked,
  onChangeParams,
  onCameraChange,
  onToggleGreenGrid,
  onExecuteSwing,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [showShaping, setShowShaping] = useState(false);
  const [phase, setPhase] = useState<MeterPhase>('idle');
  const [powerCursor, setPowerCursor] = useState(0);
  const [timingCursor, setTimingCursor] = useState(0);

  const meterRef = useRef<{
    phase: MeterPhase;
    power: number;
    timing: number;
    dir: number;
    lastTs: number;
  }>({ phase: 'idle', power: 0, timing: 0, dir: 1, lastTs: 0 });

  const club = getClubById(swingParams.clubId);

  // Keyboard H toggle for Cinema/Zen mode + Spacebar 3-click swing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setCollapsed((v) => !v);
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleSwingButton();
      } else if (e.key === 'ArrowLeft') {
        onChangeParams({
          ...swingParams,
          aimAzimuthRad: swingParams.aimAzimuthRad - 0.025,
        });
      } else if (e.key === 'ArrowRight') {
        onChangeParams({
          ...swingParams,
          aimAzimuthRad: swingParams.aimAzimuthRad + 0.025,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // High-FPS swing gauge animation loop when active
  useEffect(() => {
    if (phase === 'idle') return;
    let raf = 0;
    meterRef.current.lastTs = performance.now();

    const step = (now: number) => {
      const m = meterRef.current;
      const dt = Math.min(0.05, (now - m.lastTs) / 1000);
      m.lastTs = now;

      if (m.phase === 'power_up') {
        m.power += m.dir * dt * 1.15;
        if (m.power >= 1.04) {
          m.power = 1.04;
          m.dir = -1;
        } else if (m.power <= 0.15 && m.dir < 0) {
          // Missed click: reset smoothly
          m.phase = 'idle';
          m.power = 0;
          setPhase('idle');
          setPowerCursor(0);
          return;
        }
        setPowerCursor(m.power);
      } else if (m.phase === 'timing_down') {
        m.timing -= dt * 1.55;
        if (m.timing <= -0.35) {
          // Auto-strike on late pass
          const pwr = Math.max(0.2, Math.min(1.04, m.power));
          const err = Math.max(-1, Math.min(1, m.timing * 2.5));
          m.phase = 'idle';
          setPhase('idle');
          onExecuteSwing(pwr, err);
          return;
        }
        setTimingCursor(m.timing);
      }

      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, onExecuteSwing]);

  const handleSwingButton = () => {
    if (isBallMoving || isTurnLocked) return;
    const m = meterRef.current;

    if (m.phase === 'idle') {
      m.phase = 'power_up';
      m.power = 0.08;
      m.dir = 1;
      setPowerCursor(0.08);
      setPhase('power_up');
    } else if (m.phase === 'power_up') {
      m.phase = 'timing_down';
      m.timing = m.power;
      setTimingCursor(m.power);
      setPhase('timing_down');
    } else if (m.phase === 'timing_down') {
      const pwr = Math.max(0.15, Math.min(1.04, m.power));
      // Sweet spot is at 0.0
      const timingError = Math.max(-1, Math.min(1, m.timing * 3.1));
      m.phase = 'idle';
      setPhase('idle');
      onExecuteSwing(pwr, timingError);
    }
  };

  const swingButtonLabel =
    isBallMoving
      ? ballMotionState === 'rolling'
        ? 'Ball Rolling...'
        : 'Ball in Flight'
      : isTurnLocked
        ? 'OmniUser Turn Wait'
        : phase === 'idle'
          ? 'Start Swing (Space)'
          : phase === 'power_up'
            ? 'Set Power!'
            : 'Strike Impact!';

  const camModes: Array<{ id: CameraMode; label: string }> = [
    { id: 'follow', label: 'Follow' },
    { id: 'tee_behind', label: 'Tee' },
    { id: 'overhead', label: 'Scout' },
    { id: 'green_read', label: 'Green' },
    { id: 'free', label: 'Orbit' },
  ];

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex flex-col items-center px-3">
      {/* Collapse / Expand Cinema Mode Toggle */}
      <button
        onClick={() => setCollapsed((v) => !v)}
        className="pointer-events-auto mb-1.5 flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950/90 px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" />
            <span>Show Controls (H)</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" />
            <span>Hide Controls (H)</span>
          </>
        )}
      </button>

      {!collapsed && (
        <div className="pointer-events-auto w-full max-w-[940px] rounded-2xl border border-white/12 bg-slate-950/92 p-3.5 shadow-2xl">
          {/* Optional Shot Shaping Drawer (Draw/Fade/Loft) */}
          {showShaping && (
            <div className="mb-3 grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-white/10 pb-3 text-xs">
              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>Club Face (Start Line)</span>
                  <span className="font-mono-tabular">
                    {swingParams.faceAngleDeg > 0 ? '+' : ''}
                    {swingParams.faceAngleDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={swingParams.faceAngleDeg}
                  onChange={(e) =>
                    onChangeParams({ ...swingParams, faceAngleDeg: Number(e.target.value) })
                  }
                  className="w-full"
                />
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>Swing Path (Draw / Fade)</span>
                  <span className="font-mono-tabular">
                    {swingParams.pathAngleDeg > 0 ? '+' : ''}
                    {swingParams.pathAngleDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-6}
                  max={6}
                  step={0.5}
                  value={swingParams.pathAngleDeg}
                  onChange={(e) =>
                    onChangeParams({ ...swingParams, pathAngleDeg: Number(e.target.value) })
                  }
                  className="w-full"
                />
              </div>

              <div>
                <div className="flex justify-between text-slate-300 mb-1">
                  <span>Dynamic Loft (Punch / High)</span>
                  <span className="font-mono-tabular">
                    {swingParams.loftAdjustDeg > 0 ? '+' : ''}
                    {swingParams.loftAdjustDeg.toFixed(1)}°
                  </span>
                </div>
                <input
                  type="range"
                  min={-4}
                  max={5}
                  step={0.5}
                  value={swingParams.loftAdjustDeg}
                  onChange={(e) =>
                    onChangeParams({ ...swingParams, loftAdjustDeg: Number(e.target.value) })
                  }
                  className="w-full"
                />
              </div>
            </div>
          )}

          {/* Row 1: Club Bag Bar */}
          <div className="flex items-center gap-1 overflow-x-auto pb-2.5 border-b border-white/10">
            {CLUB_BAG.map((c) => {
              const active = c.id === swingParams.clubId;
              const isRec = c.id === recommendedClubId;
              return (
                <button
                  key={c.id}
                  onClick={() => onChangeParams({ ...swingParams, clubId: c.id })}
                  className={`relative flex flex-col items-center rounded-lg px-2.5 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-emerald-500 text-slate-950 font-bold'
                      : isRec
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <span>{c.shortName}</span>
                  <span
                    className={`text-[10px] font-mono-tabular ${
                      active ? 'text-slate-900' : 'text-slate-400'
                    }`}
                  >
                    {c.id === 'PT' ? 'Putt' : `${c.typicalCarryYds}y`}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Row 2: Aim + 3-Click Precision Swing Meter + Camera Controls */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
            {/* Aim & Shaping */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={() =>
                  onChangeParams({
                    ...swingParams,
                    aimAzimuthRad: swingParams.aimAzimuthRad - 0.04,
                  })
                }
                disabled={isBallMoving}
                className="rounded-lg bg-white/5 p-2 text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                title="Aim Left (Left Arrow)"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              <div className="px-2 text-xs">
                <div className="font-semibold text-white whitespace-nowrap">
                  {club.name}
                </div>
                <div className="text-[11px] text-slate-400 font-mono-tabular">
                  {club.loftDeg}° · {club.clubSpeedMph} mph
                </div>
              </div>

              <button
                onClick={() =>
                  onChangeParams({
                    ...swingParams,
                    aimAzimuthRad: swingParams.aimAzimuthRad + 0.04,
                  })
                }
                disabled={isBallMoving}
                className="rounded-lg bg-white/5 p-2 text-slate-200 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                title="Aim Right (Right Arrow)"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                onClick={() => setShowShaping((v) => !v)}
                className={`ml-1 flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  showShaping
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
                title="Shape Shot (Draw, Fade, Loft)"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Shape</span>
              </button>
            </div>

            {/* Precision 3-Click Timing Swing Gauge + Strike CTA */}
            <div className="flex flex-1 min-w-[240px] max-w-[380px] items-center gap-3">
              <div className="flex-1">
                <div className="flex justify-between text-[11px] text-slate-400 font-mono-tabular mb-1">
                  <span>Sweet Spot</span>
                  <span>
                    {phase === 'idle'
                      ? 'Ready (Drag ground to aim)'
                      : `${Math.round(powerCursor * 100)}% Power`}
                  </span>
                </div>

                {/* Gauge Track: 0% is Sweet Spot at left-offset 18%, 100% at right */}
                <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-slate-800 border border-white/10">
                  {/* Sweet spot target band */}
                  <div
                    className="absolute inset-y-0 bg-emerald-500/45"
                    style={{ left: '14%', width: '10%' }}
                  />
                  {/* Power fill */}
                  <div
                    className="absolute inset-y-0 left-[18%] bg-sky-400/75 transition-none"
                    style={{
                      width: `${Math.max(0, Math.min(82, powerCursor * 78))}%`,
                    }}
                  />
                  {/* Timing return marker */}
                  {phase === 'timing_down' && (
                    <div
                      className="absolute inset-y-0 w-1.5 bg-amber-300 shadow"
                      style={{
                        left: `${Math.max(0, Math.min(98, 18 + timingCursor * 78))}%`,
                      }}
                    />
                  )}
                </div>
              </div>

              <button
                onClick={handleSwingButton}
                disabled={isBallMoving || isTurnLocked}
                className={`rounded-xl px-4 py-2.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 ${
                  phase === 'timing_down'
                    ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                    : phase === 'power_up'
                      ? 'bg-sky-400 text-slate-950 hover:bg-sky-300'
                      : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                }`}
              >
                {swingButtonLabel}
              </button>
            </div>

            {/* Camera Views & Green Slope Grid */}
            <div className="flex items-center gap-1">
              <Eye className="h-3.5 w-3.5 text-slate-400 mr-0.5 hidden md:block" />
              {camModes.map((m) => (
                <button
                  key={m.id}
                  onClick={() => onCameraChange(m.id)}
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    cameraMode === m.id
                      ? 'bg-white/20 text-white'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {m.label}
                </button>
              ))}
              <button
                onClick={onToggleGreenGrid}
                className={`ml-1 flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  showGreenGrid
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
                title="Toggle Green Slope Grid"
              >
                <Grid className="h-3.5 w-3.5" />
                <span>Slope</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
