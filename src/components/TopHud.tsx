import React, { useState } from 'react';
import {
  CloudRain,
  Compass,
  Flag,
  Hammer,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import {
  CourseData,
  OmniUserRoomState,
  ShotTelemetry,
  TerrainSurface,
  WeatherPreset,
  WindState,
} from '../types/golf';
import { LIE_MODIFIERS } from '../engine/clubs';
import { WEATHER_PRESETS } from '../engine/courses';

interface TopHudProps {
  course: CourseData;
  allCourses: CourseData[];
  strokes: number;
  distanceToPinYards: number;
  elevationDeltaFeet: number;
  lie: TerrainSurface;
  wind: WindState;
  weather: WeatherPreset;
  lastTelemetry: ShotTelemetry | null;
  muted: boolean;
  isEditorMode: boolean;
  omniRoom: OmniUserRoomState | null;
  localPlayerId?: string;
  onSelectCourse: (courseId: string) => void;
  onWeatherChange: (w: WeatherPreset) => void;
  onWindChange: (wind: WindState) => void;
  onToggleMute: () => void;
  onToggleEditor: () => void;
  onOpenOmniUser: () => void;
  onOpenScorecard: () => void;
  onResetHole: () => void;
}

export const TopHud: React.FC<TopHudProps> = ({
  course,
  allCourses,
  strokes,
  distanceToPinYards,
  elevationDeltaFeet,
  lie,
  wind,
  weather,
  lastTelemetry,
  muted,
  isEditorMode,
  omniRoom,
  localPlayerId,
  onSelectCourse,
  onWeatherChange,
  onWindChange,
  onToggleMute,
  onToggleEditor,
  onOpenOmniUser,
  onOpenScorecard,
  onResetHole,
}) => {
  const [envOpen, setEnvOpen] = useState(false);
  const [courseMenuOpen, setCourseMenuOpen] = useState(false);

  const activeOmniPlayer = omniRoom?.players.find((p) => p.id === omniRoom.activePlayerId);
  const isMyOmniTurn = !omniRoom || omniRoom.activePlayerId === localPlayerId;

  const elevSign = elevationDeltaFeet > 0 ? '+' : '';

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-20 flex flex-col gap-2 p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        {/* Left: Brand + Live Hole & Shot Readout (clean unboxed text, zero pills) */}
        <div className="pointer-events-auto flex flex-col gap-1.5 rounded-xl border border-white/10 bg-slate-950/88 px-4 py-3 shadow-lg">
          <div className="flex items-center gap-3">
            <span className="font-display text-xl font-bold tracking-tight text-white">
              Glof
            </span>
            <span className="text-slate-600" aria-hidden="true">
              /
            </span>
            <button
              onClick={() => {
                setCourseMenuOpen((v) => !v);
                setEnvOpen(false);
              }}
              className="flex items-center gap-1.5 text-sm font-semibold text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
              title="Switch Course"
            >
              <Flag className="h-3.5 w-3.5" />
              <span>{course.name}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-300 font-mono-tabular">
            <span>Par {course.par}</span>
            <span className="text-slate-600">·</span>
            <span>Stroke {strokes + 1}</span>
            <span className="text-slate-600">·</span>
            <span className="text-white font-semibold">{distanceToPinYards} yds to pin</span>
            <span className="text-slate-600">·</span>
            <span
              className={
                elevationDeltaFeet >= 0 ? 'text-amber-300' : 'text-sky-300'
              }
            >
              {elevSign}
              {elevationDeltaFeet} ft elev
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-emerald-300">{LIE_MODIFIERS[lie].label}</span>
          </div>

          {omniRoom && (
            <div className="flex items-center gap-2 border-t border-white/10 pt-1.5 text-xs">
              <span className="font-semibold text-sky-400">
                OmniUser Room {omniRoom.code}
              </span>
              <span className="text-slate-600">·</span>
              <span className={isMyOmniTurn ? 'text-emerald-400 font-semibold' : 'text-slate-300'}>
                {isMyOmniTurn
                  ? 'Your turn to shoot'
                  : `Waiting for ${activeOmniPlayer?.name ?? 'player'}`}
              </span>
            </div>
          )}
        </div>

        {/* Right: Weather/Wind Readout + Mode Actions */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setEnvOpen((v) => !v);
              setCourseMenuOpen(false);
            }}
            className="flex items-center gap-3 rounded-xl border border-white/10 bg-slate-950/88 px-3.5 py-2.5 text-xs text-slate-200 hover:border-white/25 transition-colors cursor-pointer"
            title="Weather & Wind Conditions"
          >
            <span className="flex items-center gap-1.5">
              <CloudRain className="h-3.5 w-3.5 text-sky-400" />
              <span>{WEATHER_PRESETS[weather].label}</span>
            </span>
            <span className="text-slate-600">·</span>
            <span className="flex items-center gap-1.5 font-mono-tabular">
              <Wind className="h-3.5 w-3.5 text-emerald-400" />
              <Compass
                className="h-3.5 w-3.5 text-amber-300 transition-transform"
                style={{ transform: `rotate(${wind.directionDeg}deg)` }}
              />
              <span>{wind.speedMph} mph</span>
            </span>
          </button>

          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-slate-950/88 p-1">
            <button
              onClick={onOpenOmniUser}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                omniRoom
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>OmniUser Mode</span>
            </button>

            <button
              onClick={onToggleEditor}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isEditorMode
                  ? 'bg-emerald-500 text-slate-950 font-semibold'
                  : 'text-slate-200 hover:bg-white/10'
              }`}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>{isEditorMode ? 'Exit Editor' : 'Course Editor'}</span>
            </button>

            <button
              onClick={onOpenScorecard}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Scorecard"
            >
              <Trophy className="h-3.5 w-3.5" />
              <span>Scorecard</span>
            </button>

            {!omniRoom && !isEditorMode && (
              <button
                onClick={onResetHole}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Re-Tee
              </button>
            )}

            <button
              onClick={onToggleMute}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 transition-colors cursor-pointer"
              title={muted ? 'Unmute Audio' : 'Mute Audio'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Last Shot Telemetry Strip (compact, non-blocking) */}
      {lastTelemetry && !isEditorMode && (
        <div className="pointer-events-auto self-start rounded-lg border border-white/10 bg-slate-950/85 px-3.5 py-2 text-xs text-slate-300 font-mono-tabular flex flex-wrap items-center gap-3">
          <span className="font-semibold text-white">{lastTelemetry.qualityLabel}</span>
          <span className="text-slate-600">·</span>
          <span>Ball {lastTelemetry.ballSpeedMph} mph</span>
          <span className="text-slate-600">·</span>
          <span>Launch {lastTelemetry.launchAngleDeg}°</span>
          <span className="text-slate-600">·</span>
          <span>Spin {lastTelemetry.backspinRpm} rpm</span>
          <span className="text-slate-600">·</span>
          <span className="text-emerald-400">Carry {lastTelemetry.carryYards} yds</span>
          <span className="text-slate-600">·</span>
          <span className="text-sky-300">Total {lastTelemetry.totalYards} yds</span>
          <span className="text-slate-600">·</span>
          <span>Apex {lastTelemetry.apexFeet} ft</span>
        </div>
      )}

      {/* Course Selector Dropdown */}
      {courseMenuOpen && (
        <div className="pointer-events-auto self-start w-80 rounded-xl border border-white/15 bg-slate-950/95 p-2 shadow-2xl">
          <div className="px-2 py-1 text-xs font-semibold text-slate-400">
            Select Course
          </div>
          <div className="mt-1 flex flex-col gap-1 max-h-64 overflow-y-auto">
            {allCourses.map((c) => (
              <button
                key={c.id}
                onClick={() => {
                  onSelectCourse(c.id);
                  setCourseMenuOpen(false);
                }}
                className={`flex flex-col items-start rounded-lg px-3 py-2 text-left transition-colors cursor-pointer ${
                  c.id === course.id
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                <span className="text-sm font-semibold">
                  {c.name} {c.isCustom ? '(Custom)' : ''}
                </span>
                <span className="text-xs text-slate-400">{c.subtitle}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Weather & Wind Control Popover */}
      {envOpen && (
        <div className="pointer-events-auto self-end w-80 rounded-xl border border-white/15 bg-slate-950/95 p-4 shadow-2xl">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-semibold text-white">Weather & Wind</span>
            <button
              onClick={() => setEnvOpen(false)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>

          <div className="flex flex-col gap-1.5 mb-4">
            {(Object.keys(WEATHER_PRESETS) as WeatherPreset[]).map((wId) => {
              const wp = WEATHER_PRESETS[wId];
              return (
                <button
                  key={wId}
                  onClick={() => onWeatherChange(wId)}
                  className={`flex flex-col items-start rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                    weather === wId
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <span className="font-semibold">{wp.label}</span>
                  <span className="text-[11px] text-slate-400">{wp.description}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3 border-t border-white/10 pt-3 text-xs">
            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Wind Speed</span>
                <span className="font-mono-tabular">{wind.speedMph} mph</span>
              </div>
              <input
                type="range"
                min={0}
                max={32}
                step={1}
                value={wind.speedMph}
                onChange={(e) =>
                  onWindChange({ ...wind, speedMph: Number(e.target.value) })
                }
                className="w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Wind Direction</span>
                <span className="font-mono-tabular">{wind.directionDeg}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={355}
                step={5}
                value={wind.directionDeg}
                onChange={(e) =>
                  onWindChange({ ...wind, directionDeg: Number(e.target.value) })
                }
                className="w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span>Turbulence / Gusts</span>
                <span className="font-mono-tabular">{Math.round(wind.gustiness * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={wind.gustiness}
                onChange={(e) =>
                  onWindChange({ ...wind, gustiness: Number(e.target.value) })
                }
                className="w-full"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
