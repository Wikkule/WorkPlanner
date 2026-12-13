import React, { useMemo } from 'react';
import { Lock, Sparkles, CalendarCheck, CalendarX2 } from 'lucide-react';
import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  EmployeeHourSummary,
  LocationId,
  ShiftEntry,
} from '../types/schedule';
import { formatHours, LOCATION_META } from '../lib/rules';
import { WEEKDAY_SHORT_PL } from '../lib/polishCalendar';

interface ScheduleGridProps {
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  summaries: Record<string, EmployeeHourSummary>;
  locationFilter: 'all' | LocationId;
  onCellClick: (employee: Employee, day: DayInfo, viewCity: CityId) => void;
  onToggleDayOpen: (date: string) => void;
}

export const ScheduleGrid: React.FC<ScheduleGridProps> = ({
  days,
  employees,
  shifts,
  availabilityMarks,
  summaries,
  locationFilter,
  onCellClick,
  onToggleDayOpen,
}) => {
  const shiftByEmpDate = useMemo(() => {
    const map = new Map<string, ShiftEntry>();
    for (const s of shifts) {
      map.set(`${s.employeeId}__${s.date}`, s);
    }
    return map;
  }, [shifts]);

  const marksByEmpDate = useMemo(() => {
    const map = new Map<string, AvailabilityMark[]>();
    for (const m of availabilityMarks) {
      const k = `${m.employeeId}__${m.date}`;
      const arr = map.get(k) ?? [];
      arr.push(m);
      map.set(k, arr);
    }
    return map;
  }, [availabilityMarks]);

  // Organize columns by section across all 4 locations (Arkadia, Mokotów, Port Łódź, Manufaktura)
  const sections = useMemo(() => {
    const arkadiaEmps = employees.filter(
      (e) =>
        e.sheetColumns?.warsaw?.section === 'arkadia' ||
        (!e.sheetColumns?.warsaw && e.homeLocation === 'arkadia')
    );
    const mokotowEmps = employees.filter(
      (e) =>
        e.sheetColumns?.warsaw?.section === 'mokotow' ||
        (!e.sheetColumns?.warsaw && e.homeLocation === 'mokotow')
    );
    const manufakturaEmps = employees.filter(
      (e) =>
        e.homeLocation === 'manufaktura' ||
        e.sheetColumns?.lodz?.section === 'manufaktura'
    );
    const lodzEmps = employees.filter(
      (e) =>
        e.homeLocation !== 'manufaktura' &&
        e.sheetColumns?.lodz?.section !== 'manufaktura' &&
        (e.sheetColumns?.lodz !== undefined ||
          e.allowedLocations.includes('lodz') ||
          e.homeLocation === 'lodz')
    );

    const all: Array<{
      id: LocationId;
      title: string;
      city: CityId;
      headerBg: string;
      employees: Employee[];
    }> = [
      {
        id: 'arkadia',
        title: 'ARKADIA',
        city: 'warsaw',
        headerBg: 'bg-rose-100 text-rose-900 border-rose-200',
        employees: arkadiaEmps,
      },
      {
        id: 'mokotow',
        title: 'MOKOTÓW',
        city: 'warsaw',
        headerBg: 'bg-amber-100 text-amber-900 border-amber-200',
        employees: mokotowEmps,
      },
      {
        id: 'lodz',
        title: 'PORT ŁÓDŹ',
        city: 'lodz',
        headerBg: 'bg-sky-100 text-sky-900 border-sky-200',
        employees: lodzEmps,
      },
      {
        id: 'manufaktura',
        title: 'ŁÓDŹ MANUFAKTURA',
        city: 'lodz',
        headerBg: 'bg-teal-100 text-teal-900 border-teal-200',
        employees: manufakturaEmps,
      },
    ];

    if (locationFilter === 'all') return all.filter((s) => s.employees.length > 0);
    return all.filter((s) => s.id === locationFilter);
  }, [employees, locationFilter]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      {/* Legend bar */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
        <span className="font-semibold text-slate-700">Color key:</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-[#ffcccc] border border-rose-300" />
          Locked (Sheet)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-indigo-100 border border-indigo-400 border-dashed" />
          Auto-generated
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-[#ff00ff]/25 border border-[#d900d9]" />
          Magenta (Other point in city)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-cyan-200 border border-cyan-500" />
          Cyan (Other city: Łódź / Warsaw)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-white border border-slate-300" />
          White (Day off)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-[#d9ead3] border border-emerald-400" />
          Niedziela handlowa
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3.5 h-3.5 rounded bg-[#ffffcc] border border-amber-300" />
          Closed / Holiday
        </span>
        <span className="ml-auto text-[11px] text-slate-400">
          Click any cell to edit shift or day off • Click date to toggle Open/Closed
        </span>
      </div>

      {/* Scrollable Matrix */}
      <div className="overflow-x-auto schedule-scroll max-h-[72vh]">
        <table className="border-collapse text-xs w-max min-w-full">
          <thead className="sticky top-0 z-20 shadow-xs">
            {/* Section Header Row */}
            <tr>
              <th
                rowSpan={2}
                className="sticky left-0 z-30 bg-slate-100 border-b border-r border-slate-300 px-3 py-2 text-left font-bold text-slate-700 min-w-[118px]"
              >
                Dzień
              </th>
              {sections.map((sec, sIdx) => (
                <th
                  key={sec.id}
                  colSpan={sec.employees.length}
                  className={`px-3 py-1.5 text-center font-bold tracking-wide border-b border-r-2 border-slate-300 ${sec.headerBg} ${
                    sIdx > 0 ? 'border-l-2 border-l-slate-400' : ''
                  }`}
                >
                  {sec.title}
                </th>
              ))}
            </tr>

            {/* Employee Name Row */}
            <tr className="bg-slate-50">
              {sections.map((sec, sIdx) =>
                sec.employees.map((emp, eIdx) => {
                  const sum = summaries[emp.id];
                  const statusBadge =
                    sum?.status === 'under_min'
                      ? 'text-rose-700 bg-rose-100'
                      : sum?.status === 'over_max'
                        ? 'text-amber-800 bg-amber-100'
                        : 'text-slate-600 bg-slate-200/70';
                  return (
                    <th
                      key={`${sec.id}-${emp.id}`}
                      className={`px-2 py-2 border-b border-r border-slate-200 min-w-[106px] align-bottom ${
                        sIdx > 0 && eIdx === 0 ? 'border-l-2 border-l-slate-400' : ''
                      } ${!emp.active ? 'opacity-50' : ''}`}
                    >
                      <div className="font-semibold text-slate-800 truncate max-w-[104px]" title={emp.name}>
                        {emp.name}
                      </div>
                      <div className="mt-1 flex items-center justify-center gap-1">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${statusBadge}`}>
                          {sum ? formatHours(sum.totalHours) : '0h'}
                        </span>
                        {emp.minHours !== undefined && (
                          <span className="text-[9px] text-slate-400">
                            {emp.maxHours ? `${emp.minHours}-${emp.maxHours}` : `≥${emp.minHours}`}
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })
              )}
            </tr>
          </thead>

          <tbody>
            {days.map((day) => {
              const rowBg = !day.isOpen
                ? 'bg-[#ffffcc]/80'
                : day.isTradingSunday
                  ? 'bg-[#d9ead3]/65'
                  : 'bg-white';
              const weekdayLabel = WEEKDAY_SHORT_PL[day.weekday];
              const isWeekend = day.weekday === 0 || day.weekday === 6;

              return (
                <tr key={day.date} className={`${rowBg} hover:brightness-[0.98] transition-colors`}>
                  {/* Sticky Date Cell */}
                  <td
                    onClick={() => onToggleDayOpen(day.date)}
                    title="Click to toggle whether stores are open on this day"
                    className={`sticky left-0 z-10 border-b border-r border-slate-300 px-2.5 py-1.5 cursor-pointer select-none ${
                      !day.isOpen
                        ? 'bg-[#ffffcc]'
                        : day.isTradingSunday
                          ? 'bg-[#d9ead3]'
                          : 'bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={`font-semibold tabular-nums ${isWeekend ? 'text-rose-700' : 'text-slate-800'}`}>
                        {day.date.slice(8, 10)}.{day.date.slice(5, 7)}
                      </span>
                      <span
                        className={`text-[10px] font-medium px-1 py-0.5 rounded ${
                          day.isTradingSunday
                            ? 'bg-emerald-600 text-white'
                            : !day.isOpen
                              ? 'bg-amber-200 text-amber-900'
                              : isWeekend
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-slate-200/70 text-slate-600'
                        }`}
                      >
                        {weekdayLabel}
                      </span>
                    </div>
                    {day.holidayName && (
                      <div className="text-[9px] text-amber-800 truncate max-w-[106px]" title={day.holidayName}>
                        {day.holidayName}
                      </div>
                    )}
                    {!day.holidayName && !day.isOpen && (
                      <div className="text-[9px] text-amber-700 flex items-center gap-0.5">
                        <CalendarX2 className="w-2.5 h-2.5" /> Closed
                      </div>
                    )}
                    {day.isTradingSunday && (
                      <div className="text-[9px] text-emerald-800 flex items-center gap-0.5">
                        <CalendarCheck className="w-2.5 h-2.5" /> Handlowa
                      </div>
                    )}
                  </td>

                  {/* Employee Cells */}
                  {sections.map((sec, sIdx) =>
                    sec.employees.map((emp, eIdx) => {
                      const shift = shiftByEmpDate.get(`${emp.id}__${day.date}`);
                      const marks = marksByEmpDate.get(`${emp.id}__${day.date}`) ?? [];

                      const shiftInThisCity =
                        shift &&
                        ((sec.city === 'warsaw' &&
                          (shift.location === 'arkadia' || shift.location === 'mokotow')) ||
                          (sec.city === 'lodz' &&
                            (shift.location === 'lodz' || shift.location === 'manufaktura')));
                      const shiftInOtherCity = shift && !shiftInThisCity;
                      const isCrossInSection = Boolean(shiftInThisCity && shift.location !== sec.id);

                      const isDayOff = marks.some(
                        (m) => m.kind === 'day_off' && (m.city === 'all' || m.city === sec.city)
                      );
                      const isCyan =
                        shiftInOtherCity ||
                        marks.some(
                          (m) => m.kind === 'other_city' && (m.city === 'all' || m.city === sec.city)
                        );
                      const isWeekdayBlocked =
                        emp.allowedWeekdays !== undefined &&
                        !emp.allowedWeekdays.includes(day.weekday);

                      let cellClass = 'bg-[#ffcccc]/45';
                      if (!day.isOpen && !shiftInThisCity) {
                        cellClass = 'bg-[#ffffcc]/70';
                      } else if (shiftInThisCity) {
                        if (isCrossInSection) {
                          cellClass =
                            shift.origin === 'generated'
                              ? 'bg-fuchsia-200/80 ring-1 ring-inset ring-fuchsia-500 border-dashed'
                              : 'bg-[#ff00ff]/25';
                        } else if (shift.origin === 'generated') {
                          cellClass = 'bg-indigo-100/90';
                        } else {
                          cellClass = 'bg-[#ffcccc]/90';
                        }
                      } else if (isCyan) {
                        cellClass = 'bg-cyan-200/80';
                      } else if (isDayOff || isWeekdayBlocked) {
                        cellClass = 'bg-white';
                      } else if (day.isTradingSunday) {
                        cellClass = 'bg-[#d9ead3]/75';
                      }

                      return (
                        <td
                          key={`${sec.id}-${emp.id}-${day.date}`}
                          onClick={() => onCellClick(emp, day, sec.city)}
                          className={`border-b border-r border-slate-200 px-1.5 py-1 text-center cursor-pointer transition hover:ring-2 hover:ring-inset hover:ring-indigo-500 ${cellClass} ${
                            sIdx > 0 && eIdx === 0 ? 'border-l-2 border-l-slate-400' : ''
                          }`}
                        >
                          {shiftInThisCity ? (
                            <div className="flex flex-col items-center leading-tight">
                              <div className="flex items-center gap-0.5 font-semibold text-slate-900 tabular-nums text-[11px]">
                                {shift.locked ? (
                                  <Lock className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                ) : (
                                  <Sparkles className="w-2.5 h-2.5 text-indigo-600 shrink-0" />
                                )}
                                <span>
                                  {shift.start}-{shift.end}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 mt-0.5">
                                <span className="text-[10px] text-slate-600">
                                  {formatHours(shift.hours)}
                                </span>
                                {isCrossInSection && (
                                  <span className="text-[9px] font-bold px-1 rounded bg-fuchsia-600 text-white">
                                    →{LOCATION_META[shift.location].shortName}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : isCyan ? (
                            <div className="text-[10px] font-semibold text-cyan-900">
                              → {sec.city === 'warsaw' ? 'ŁÓDŹ' : 'WAW'}
                              {shiftInOtherCity && (
                                <div className="text-[9px] font-normal text-cyan-800">
                                  {shift.start}-{shift.end}
                                </div>
                              )}
                            </div>
                          ) : isDayOff ? (
                            <span className="text-[10px] font-medium text-slate-400">OFF</span>
                          ) : isWeekdayBlocked && day.isOpen ? (
                            <span className="text-[9px] text-slate-300">N/A</span>
                          ) : (
                            <span className="text-slate-300 text-[10px]">—</span>
                          )}
                        </td>
                      );
                    })
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
