import React, { useState } from 'react';
import { Play, Plus, Save, Trash2 } from 'lucide-react';
import { CourseData, CourseEditorTool, WeatherPreset } from '../types/golf';
import { WEATHER_PRESETS } from '../engine/courses';

interface CourseEditorPanelProps {
  course: CourseData;
  tool: CourseEditorTool;
  brushRadius: number;
  brushStrength: number;
  onToolChange: (t: CourseEditorTool) => void;
  onBrushRadiusChange: (r: number) => void;
  onBrushStrengthChange: (s: number) => void;
  onCourseMetaChange: (partial: Partial<CourseData>) => void;
  onNewBlankCourse: () => void;
  onSaveCourse: () => void;
  onPlayCourse: () => void;
  onDeleteCourse?: () => void;
}

const SCULPT_TOOLS: Array<{ id: CourseEditorTool; label: string }> = [
  { id: 'raise', label: 'Raise Hill' },
  { id: 'lower', label: 'Lower Valley' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'flatten', label: 'Flatten' },
];

const PAINT_TOOLS: Array<{ id: CourseEditorTool; label: string }> = [
  { id: 'paint_fairway', label: 'Fairway' },
  { id: 'paint_green', label: 'Green' },
  { id: 'paint_rough', label: 'Rough' },
  { id: 'paint_bunker', label: 'Sand Bunker' },
  { id: 'paint_water', label: 'Water' },
];

const OBJECT_TOOLS: Array<{ id: CourseEditorTool; label: string }> = [
  { id: 'place_pine', label: 'Pine Tree' },
  { id: 'place_oak', label: 'Oak Tree' },
  { id: 'place_boulder', label: 'Boulder' },
  { id: 'place_bridge', label: 'Bridge' },
  { id: 'set_tee', label: 'Move Tee' },
  { id: 'set_pin', label: 'Move Pin' },
  { id: 'erase_obstacle', label: 'Erase Prop' },
];

export const CourseEditorPanel: React.FC<CourseEditorPanelProps> = ({
  course,
  tool,
  brushRadius,
  brushStrength,
  onToolChange,
  onBrushRadiusChange,
  onBrushStrengthChange,
  onCourseMetaChange,
  onNewBlankCourse,
  onSaveCourse,
  onPlayCourse,
  onDeleteCourse,
}) => {
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = () => {
    onSaveCourse();
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-20 flex justify-center px-3">
      <div className="pointer-events-auto w-full max-w-[980px] rounded-2xl border border-white/15 bg-slate-950/92 p-4 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={course.name}
              onChange={(e) => onCourseMetaChange({ name: e.target.value })}
              placeholder="Course Name"
              className="rounded-lg border border-white/15 bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white outline-none focus:border-emerald-400"
            />
            <select
              value={course.par}
              onChange={(e) => onCourseMetaChange({ par: Number(e.target.value) })}
              className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value={3}>Par 3</option>
              <option value={4}>Par 4</option>
              <option value={5}>Par 5</option>
            </select>
            <select
              value={course.defaultWeather}
              onChange={(e) =>
                onCourseMetaChange({ defaultWeather: e.target.value as WeatherPreset })
              }
              className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
            >
              {(Object.keys(WEATHER_PRESETS) as WeatherPreset[]).map((w) => (
                <option key={w} value={w}>
                  {WEATHER_PRESETS[w].label}
                </option>
              ))}
            </select>
            <span className="text-[11px] text-slate-400">
              Click terrain to sculpt · Hold Shift + Drag to Orbit
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={onNewBlankCourse}
              className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
            {course.isCustom && onDeleteCourse && (
              <button
                onClick={onDeleteCourse}
                className="flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/30 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              onClick={handleSave}
              className="flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savedNotice ? 'Saved!' : 'Save Course'}</span>
            </button>
            <button
              onClick={onPlayCourse}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Play Course</span>
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
          {/* Sculpt + Paint + Object Buttons */}
          <div className="md:col-span-9 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-16 text-[11px] text-slate-400">Elevation</span>
              {SCULPT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => onToolChange(t.id)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                    tool === t.id
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {t.label}
                </button>
              ))}
              <span className="mx-1 text-slate-700">|</span>
              <span className="text-[11px] text-slate-400">Paint</span>
              {PAINT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => onToolChange(t.id)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                    tool === t.id
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="w-16 text-[11px] text-slate-400">Objects</span>
              {OBJECT_TOOLS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => onToolChange(t.id)}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition-colors cursor-pointer ${
                    tool === t.id
                      ? 'bg-amber-400 text-slate-950 font-semibold'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Brush Size & Strength Sliders */}
          <div className="md:col-span-3 flex flex-col justify-center gap-2 border-t md:border-t-0 md:border-l border-white/10 pt-2 md:pt-0 md:pl-3">
            <div>
              <div className="flex justify-between text-slate-300 mb-0.5">
                <span>Brush Radius</span>
                <span className="font-mono-tabular">{brushRadius}m</span>
              </div>
              <input
                type="range"
                min={5}
                max={42}
                step={1}
                value={brushRadius}
                onChange={(e) => onBrushRadiusChange(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <div>
              <div className="flex justify-between text-slate-300 mb-0.5">
                <span>Brush Strength</span>
                <span className="font-mono-tabular">{brushStrength.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={2.5}
                step={0.1}
                value={brushStrength}
                onChange={(e) => onBrushStrengthChange(Number(e.target.value))}
                className="w-full"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
