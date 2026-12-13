import React, { useState } from 'react';
import { UserPlus, CheckCircle2, AlertCircle } from 'lucide-react';
import type { Employee, EmployeeHourSummary, LocationId } from '../types/schedule';
import { ALL_LOCATIONS, formatHours, LOCATION_META, normalizeEmployeeId } from '../lib/rules';
import { WEEKDAY_SHORT_PL } from '../lib/polishCalendar';

interface EmployeesPanelProps {
  employees: Employee[];
  summaries: Record<string, EmployeeHourSummary>;
  onUpdateEmployee: (emp: Employee) => void;
  onAddEmployee: (emp: Employee) => void;
}

const ALL_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun

export const EmployeesPanel: React.FC<EmployeesPanelProps> = ({
  employees,
  summaries,
  onUpdateEmployee,
  onAddEmployee,
}) => {
  const [newName, setNewName] = useState('');
  const [newHome, setNewHome] = useState<LocationId>('arkadia');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const id = normalizeEmployeeId(trimmed);
    if (employees.some((emp) => emp.id === id)) return;
    const allowed: LocationId[] =
      newHome === 'lodz' || newHome === 'manufaktura'
        ? ['lodz', 'manufaktura']
        : ['arkadia', 'mokotow'];
    onAddEmployee({
      id,
      name: trimmed,
      homeLocation: newHome,
      allowedLocations: allowed,
      active: true,
    });
    setNewName('');
  };

  const toggleLocation = (emp: Employee, loc: LocationId) => {
    const has = emp.allowedLocations.includes(loc);
    const next = has
      ? emp.allowedLocations.filter((l) => l !== loc)
      : [...emp.allowedLocations, loc];
    if (next.length === 0) return;
    onUpdateEmployee({ ...emp, allowedLocations: next });
  };

  const toggleWeekday = (emp: Employee, dow: number) => {
    const current = emp.allowedWeekdays ?? [0, 1, 2, 3, 4, 5, 6];
    const has = current.includes(dow);
    const next = has ? current.filter((d) => d !== dow) : [...current, dow];
    if (next.length === 0) return;
    onUpdateEmployee({
      ...emp,
      allowedWeekdays: next.length === 7 ? undefined : next.sort(),
    });
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-800">Employees & Monthly Constraints</h2>
            <p className="text-xs text-slate-500">
              Configure active staff, allowed locations, weekday limits, and min/max hour targets. Changes apply on next Auto-Generate.
            </p>
          </div>
          <form onSubmit={handleAdd} className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Add employee name..."
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <select
              value={newHome}
              onChange={(e) => setNewHome(e.target.value as LocationId)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              <option value="arkadia">Arkadia</option>
              <option value="mokotow">Mokotów</option>
              <option value="lodz">Port Łódź</option>
              <option value="manufaktura">Łódź Manufaktura</option>
            </select>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50/80 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Active</th>
                <th className="text-left px-4 py-2.5 font-semibold">Employee</th>
                <th className="text-left px-4 py-2.5 font-semibold">Home</th>
                <th className="text-left px-4 py-2.5 font-semibold">Allowed Locations</th>
                <th className="text-left px-4 py-2.5 font-semibold">Allowed Days</th>
                <th className="text-left px-4 py-2.5 font-semibold">Min / Max (h)</th>
                <th className="text-left px-4 py-2.5 font-semibold min-w-[200px]">Month Hours</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {employees.map((emp) => {
                const sum = summaries[emp.id] ?? {
                  employeeId: emp.id,
                  lockedHours: 0,
                  generatedHours: 0,
                  totalHours: 0,
                  shiftCount: 0,
                  status: 'ok' as const,
                };
                const targetRef = emp.maxHours ?? emp.minHours ?? 168;
                const pct = Math.min(100, (sum.totalHours / Math.max(1, targetRef)) * 100);
                const barColor =
                  sum.status === 'over_max'
                    ? 'bg-amber-500'
                    : sum.status === 'under_min'
                      ? 'bg-rose-500'
                      : 'bg-emerald-500';

                return (
                  <tr key={emp.id} className={!emp.active ? 'bg-slate-50/70 opacity-60' : 'hover:bg-slate-50/60'}>
                    <td className="px-4 py-2.5">
                      <input
                        type="checkbox"
                        checked={emp.active}
                        onChange={(e) => onUpdateEmployee({ ...emp, active: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                        {emp.name}
                        {emp.isManager && (
                          <span className="px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-800 text-[10px] font-semibold">
                            Manager
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400">{sum.shiftCount} shifts</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        value={emp.homeLocation}
                        onChange={(e) =>
                          onUpdateEmployee({
                            ...emp,
                            homeLocation: e.target.value as LocationId,
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-200 bg-white text-xs"
                      >
                        <option value="arkadia">Arkadia</option>
                        <option value="mokotow">Mokotów</option>
                        <option value="lodz">Port Łódź</option>
                        <option value="manufaktura">Łódź Manufaktura</option>
                      </select>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex gap-1">
                        {ALL_LOCATIONS.map((loc) => {
                          const on = emp.allowedLocations.includes(loc);
                          return (
                            <button
                              key={loc}
                              type="button"
                              onClick={() => toggleLocation(emp, loc)}
                              className={`px-2 py-0.5 rounded text-[10px] font-semibold border transition ${
                                on
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600'
                              }`}
                            >
                              {LOCATION_META[loc].shortName}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex gap-0.5">
                        {ALL_WEEKDAYS.map((dow) => {
                          const on = !emp.allowedWeekdays || emp.allowedWeekdays.includes(dow);
                          return (
                            <button
                              key={dow}
                              type="button"
                              onClick={() => toggleWeekday(emp, dow)}
                              className={`w-6 py-0.5 rounded text-[10px] font-medium border transition ${
                                on
                                  ? 'bg-slate-800 text-white border-slate-800'
                                  : 'bg-white text-slate-300 border-slate-200 hover:text-slate-500'
                              }`}
                            >
                              {WEEKDAY_SHORT_PL[dow]}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={300}
                          placeholder="Min"
                          value={emp.minHours ?? ''}
                          onChange={(e) =>
                            onUpdateEmployee({
                              ...emp,
                              minHours: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          className="w-14 px-1.5 py-1 rounded border border-slate-200 text-xs tabular-nums"
                        />
                        <span className="text-slate-400">–</span>
                        <input
                          type="number"
                          min={0}
                          max={300}
                          placeholder="Max"
                          value={emp.maxHours ?? ''}
                          onChange={(e) =>
                            onUpdateEmployee({
                              ...emp,
                              maxHours: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          className="w-14 px-1.5 py-1 rounded border border-slate-200 text-xs tabular-nums"
                        />
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {formatHours(sum.totalHours)}
                          <span className="text-[10px] font-normal text-slate-400 ml-1">
                            ({sum.lockedHours.toFixed(1)} locked + {sum.generatedHours.toFixed(1)} gen)
                          </span>
                        </span>
                        {sum.status === 'ok' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        )}
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
