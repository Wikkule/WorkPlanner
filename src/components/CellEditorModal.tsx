import React, { useState } from 'react';
import { Lock, Unlock, X, CalendarOff, ArrowRightLeft, Trash2 } from 'lucide-react';
import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  LocationId,
  ShiftEntry,
  ShiftType,
} from '../types/schedule';
import {
  ALL_LOCATIONS,
  calcShiftHours,
  classifyShift,
  isSheetCrossLocation,
  LOCATION_META,
  SHIFT_TEMPLATES,
} from '../lib/rules';

interface CellEditorModalProps {
  employee: Employee;
  day: DayInfo;
  viewCity: CityId;
  shift: ShiftEntry | undefined;
  marks: AvailabilityMark[];
  onSaveShift: (shift: ShiftEntry) => void;
  onRemoveShift: (employeeId: string, date: string) => void;
  onSetDayOff: (employeeId: string, date: string, city: CityId | 'all', enabled: boolean) => void;
  onClose: () => void;
}

export const CellEditorModal: React.FC<CellEditorModalProps> = ({
  employee,
  day,
  viewCity,
  shift,
  marks,
  onSaveShift,
  onRemoveShift,
  onSetDayOff,
  onClose,
}) => {
  const defaultLoc: LocationId =
    shift?.location ??
    (viewCity === 'lodz'
      ? employee.homeLocation === 'manufaktura'
        ? 'manufaktura'
        : 'lodz'
      : employee.homeLocation === 'lodz' || employee.homeLocation === 'manufaktura'
        ? employee.allowedLocations.includes('mokotow') && !employee.allowedLocations.includes('arkadia')
          ? 'mokotow'
          : 'arkadia'
        : employee.homeLocation);

  const [location, setLocation] = useState<LocationId>(defaultLoc);
  const [start, setStart] = useState<string>(shift?.start ?? SHIFT_TEMPLATES[defaultLoc].first.start);
  const [end, setEnd] = useState<string>(shift?.end ?? SHIFT_TEMPLATES[defaultLoc].first.end);
  const [locked, setLocked] = useState<boolean>(shift?.locked ?? true);

  const isDayOff = marks.some(
    (m) => m.kind === 'day_off' && (m.city === 'all' || m.city === viewCity)
  );

  const applyTemplate = (type: Exclude<ShiftType, 'custom'>, loc: LocationId = location) => {
    const tpl = SHIFT_TEMPLATES[loc][type];
    setLocation(loc);
    setStart(tpl.start);
    setEnd(tpl.end);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const hours = calcShiftHours(start, end);
    if (hours <= 0) return;
    const isCrossLocation = isSheetCrossLocation(employee, location);
    onSaveShift({
      employeeId: employee.id,
      date: day.date,
      location,
      shiftType: classifyShift(start, end),
      start,
      end,
      hours,
      origin:
        shift?.origin === 'sheet' &&
        shift.start === start &&
        shift.end === end &&
        shift.location === location
          ? 'sheet'
          : 'manual',
      locked,
      isCrossLocation,
    });
    onClose();
  };

  const hoursPreview = calcShiftHours(start, end);
  const isCrossPreview = isSheetCrossLocation(employee, location);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white shadow-xl border border-slate-200 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50">
          <div>
            <h3 className="font-semibold text-slate-900">{employee.name}</h3>
            <p className="text-xs text-slate-500">
              {day.date} {day.holidayName ? `• ${day.holidayName}` : ''}
              {day.isTradingSunday ? ' • Niedziela handlowa' : ''}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          {/* Quick Day Off Toggle */}
          <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
            <div className="flex items-center gap-2 text-sm text-slate-700">
              <CalendarOff className="w-4 h-4 text-slate-500" />
              <span>Day off (white cell — unavailable)</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const isDualCity =
                  (employee.allowedLocations.includes('lodz') ||
                    employee.allowedLocations.includes('manufaktura')) &&
                  (employee.allowedLocations.includes('arkadia') ||
                    employee.allowedLocations.includes('mokotow'));
                onSetDayOff(employee.id, day.date, isDualCity ? viewCity : 'all', !isDayOff);
                if (!isDayOff && shift) {
                  onRemoveShift(employee.id, day.date);
                }
                onClose();
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                isDayOff
                  ? 'bg-slate-800 text-white hover:bg-slate-700'
                  : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isDayOff ? 'Remove Day Off' : 'Mark Day Off'}
            </button>
          </div>

          {/* Location selector */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Workplace Location
            </label>
            <div className="grid grid-cols-2 gap-2">
              {ALL_LOCATIONS.map((loc) => {
                const active = location === loc;
                const allowed = employee.allowedLocations.includes(loc);
                return (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => {
                      const prevType = classifyShift(start, end);
                      if (prevType !== 'custom') {
                        applyTemplate(prevType, loc);
                      } else {
                        setLocation(loc);
                      }
                    }}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : allowed
                          ? 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          : 'bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {LOCATION_META[loc].name}
                  </button>
                );
              })}
            </div>
            {isCrossPreview && (
              <p className="mt-1.5 text-xs text-fuchsia-700 flex items-center gap-1">
                <ArrowRightLeft className="w-3.5 h-3.5" />
                Cross-location shift (shown in magenta in Google Sheets)
              </p>
            )}
          </div>

          {/* Shift Presets */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1.5">
              Quick Shift Presets ({LOCATION_META[location].name})
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(['first', 'middle', 'second'] as const).map((t) => {
                const tpl = SHIFT_TEMPLATES[location][t];
                const isSelected = start === tpl.start && end === tpl.end;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => applyTemplate(t)}
                    className={`p-2 rounded-lg border text-left transition ${
                      isSelected
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-900'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">{tpl.label} shift</div>
                    <div className="text-[11px] text-slate-500">
                      {tpl.start}–{tpl.end}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Start / End Time */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Start</label>
              <input
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">End</label>
              <input
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Lock Toggle */}
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setLocked((v) => !v)}
              className={`inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border transition ${
                locked
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              {locked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
              {locked ? 'Locked (solver will not change)' : 'Unlocked (solver may adjust)'}
            </button>
            <span className="text-xs font-semibold text-slate-600">
              Duration: {hoursPreview > 0 ? `${hoursPreview.toFixed(2)}h` : 'Invalid'}
            </span>
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
            {shift ? (
              <button
                type="button"
                onClick={() => {
                  onRemoveShift(employee.id, day.date);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove Shift
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={hoursPreview <= 0}
                className="px-4 py-2 rounded-lg text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                Save Shift
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
