import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { DayInfo, Employee, LocationId, ShiftEntry } from '../types/schedule';
import { ALL_LOCATIONS, getDayDemand, LOCATION_META } from '../lib/rules';
import { WEEKDAY_SHORT_PL } from '../lib/polishCalendar';

interface CoverageViewProps {
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  activeLocations?: LocationId[];
}

export const CoverageView: React.FC<CoverageViewProps> = ({
  days,
  employees,
  shifts,
  activeLocations = ALL_LOCATIONS,
}) => {
  const locationsToShow = activeLocations.length > 0 ? activeLocations : ALL_LOCATIONS;
  const empById = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  const shiftsByDateLoc = useMemo(() => {
    const map = new Map<string, ShiftEntry[]>();
    for (const s of shifts) {
      const k = `${s.date}__${s.location}`;
      const arr = map.get(k) ?? [];
      arr.push(s);
      map.set(k, arr);
    }
    return map;
  }, [shifts]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">Daily Staffing Coverage</h2>
          <p className="text-xs text-slate-500">
            Verify required headcount per shift (1st / Mid / 2nd) across{' '}
            {locationsToShow.map((loc) => LOCATION_META[loc].name).join(', ')}.
          </p>
        </div>
      </div>

      <div className="overflow-x-auto max-h-[72vh] schedule-scroll">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
            <tr>
              <th className="text-left px-3 py-2 border-b border-r border-slate-200 w-28">Date</th>
              {locationsToShow.map((loc) => (
                <th
                  key={loc}
                  className="text-left px-3 py-2 border-b border-r border-slate-200 min-w-[260px]"
                >
                  {LOCATION_META[loc].name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              return (
                <tr
                  key={day.date}
                  className={
                    !day.isOpen
                      ? 'bg-[#ffffcc]/70'
                      : day.isTradingSunday
                        ? 'bg-[#d9ead3]/45'
                        : 'bg-white'
                  }
                >
                  <td className="px-3 py-2 border-b border-r border-slate-200 align-top">
                    <div className="font-semibold text-slate-800">
                      {day.date.slice(8, 10)}.{day.date.slice(5, 7)} ({WEEKDAY_SHORT_PL[day.weekday]})
                    </div>
                    {day.holidayName && (
                      <div className="text-[10px] text-amber-800">{day.holidayName}</div>
                    )}
                    {!day.isOpen && !day.holidayName && (
                      <div className="text-[10px] text-amber-700">Closed</div>
                    )}
                    {day.isTradingSunday && (
                      <div className="text-[10px] text-emerald-700 font-medium">Handlowa</div>
                    )}
                  </td>

                  {locationsToShow.map((loc) => {
                    const list = shiftsByDateLoc.get(`${day.date}__${loc}`) ?? [];
                    if (!day.isOpen && list.length === 0) {
                      return (
                        <td
                          key={loc}
                          className="px-3 py-2 border-b border-r border-slate-200 text-slate-400 italic"
                        >
                          Closed
                        </td>
                      );
                    }

                    const demand = getDayDemand(loc, day.weekday);
                    const totalReq = demand.first + demand.middle + demand.second;
                    const firsts = list.filter((s) => s.shiftType === 'first');
                    const mids = list.filter((s) => s.shiftType === 'middle');
                    const seconds = list.filter((s) => s.shiftType === 'second');
                    const customs = list.filter((s) => s.shiftType === 'custom');

                    const isComplete = list.length >= totalReq;

                    const renderRow = (
                      label: string,
                      req: number,
                      assigned: ShiftEntry[]
                    ) => {
                      if (req === 0 && assigned.length === 0) return null;
                      const ok = assigned.length >= req;
                      return (
                        <div className="flex items-start gap-1.5 py-0.5">
                          <span
                            className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold w-12 text-center ${
                              ok
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-rose-100 text-rose-700 border border-rose-300'
                            }`}
                          >
                            {label} {assigned.length}/{req}
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {assigned.map((s) => {
                              const emp = empById.get(s.employeeId);
                              return (
                                <span
                                  key={`${s.employeeId}-${s.start}`}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                    s.isCrossLocation
                                      ? 'bg-fuchsia-100 text-fuchsia-800 border border-fuchsia-300'
                                      : s.origin === 'generated'
                                        ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                        : 'bg-rose-50 text-slate-800 border border-rose-200'
                                  }`}
                                >
                                  {emp?.name.split(' ')[0] ?? s.employeeId}{' '}
                                  <span className="opacity-70">{s.start}-{s.end}</span>
                                </span>
                              );
                            })}
                            {assigned.length < req && (
                              <span className="text-[10px] text-rose-600 font-semibold italic">
                                Missing {req - assigned.length}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    };

                    return (
                      <td
                        key={loc}
                        className="px-3 py-1.5 border-b border-r border-slate-200 align-top"
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[10px] font-medium text-slate-500">
                            Staff: {list.length}/{totalReq}
                          </span>
                          {isComplete ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                          )}
                        </div>
                        {renderRow('1st', demand.first, firsts)}
                        {renderRow('Mid', demand.middle, mids)}
                        {renderRow('2nd', demand.second, seconds)}
                        {customs.length > 0 && renderRow('Other', 0, customs)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
