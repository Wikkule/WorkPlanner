import { describe, expect, it } from 'vitest';
import { getDaysInMonth, getPolishHolidays, getTradingSundays } from '../polishCalendar';
import { applyDefaultRulesToEmployee, getDayDemand, SHIFT_TEMPLATES } from '../rules';
import { generateMonthSchedule } from '../scheduler';
import { buildScheduleXlsx } from '../xlsxExporter';
import { parseScheduleXlsx } from '../xlsxParser';
import type { AvailabilityMark, Employee, ShiftEntry } from '../../types/schedule';

describe('Polish calendar & niedziele handlowe', () => {
  it('computes 2026 holidays including Dec 24 Wigilia', () => {
    const holidays = getPolishHolidays(2026);
    expect(holidays.has('2026-01-01')).toBe(true);
    expect(holidays.has('2026-01-06')).toBe(true);
    expect(holidays.has('2026-04-05')).toBe(true); // Easter 2026
    expect(holidays.has('2026-04-06')).toBe(true); // Easter Monday 2026
    expect(holidays.has('2026-12-24')).toBe(true); // Wigilia (from 2025+)
    expect(holidays.has('2026-12-25')).toBe(true);
    expect(holidays.has('2026-12-26')).toBe(true);
  });

  it('computes 2026 December trading Sundays (Dec 6, 13, 20; Dec 27 closed)', () => {
    const trading = getTradingSundays(2026);
    expect(trading.has('2026-12-06')).toBe(true);
    expect(trading.has('2026-12-13')).toBe(true);
    expect(trading.has('2026-12-20')).toBe(true);
    expect(trading.has('2026-12-27')).toBe(false);

    const decDays = getDaysInMonth('2026-12');
    const byDate = Object.fromEntries(decDays.map((d) => [d.date, d]));
    expect(byDate['2026-12-06'].isOpen).toBe(true);
    expect(byDate['2026-12-06'].isTradingSunday).toBe(true);
    expect(byDate['2026-12-24'].isOpen).toBe(false);
    expect(byDate['2026-12-25'].isOpen).toBe(false);
    expect(byDate['2026-12-26'].isOpen).toBe(false);
    expect(byDate['2026-12-27'].isOpen).toBe(false);
  });
});

describe('Staffing demand rules', () => {
  it('matches Arkadia & Mokotów weekday rules', () => {
    // Mon, Tue, Sun -> 1/1/1
    expect(getDayDemand('arkadia', 1)).toEqual({ first: 1, second: 1, middle: 1 });
    expect(getDayDemand('arkadia', 2)).toEqual({ first: 1, second: 1, middle: 1 });
    expect(getDayDemand('mokotow', 0)).toEqual({ first: 1, second: 1, middle: 1 });
    // Wed, Thu, Fri, Sat -> 2/2/0
    expect(getDayDemand('arkadia', 3)).toEqual({ first: 2, second: 2, middle: 0 });
    expect(getDayDemand('arkadia', 4)).toEqual({ first: 2, second: 2, middle: 0 });
    expect(getDayDemand('mokotow', 5)).toEqual({ first: 2, second: 2, middle: 0 });
    expect(getDayDemand('mokotow', 6)).toEqual({ first: 2, second: 2, middle: 0 });
  });

  it('matches Port Łódź & Łódź Manufaktura weekday rules', () => {
    // Mon-Fri & Sun -> 1/1/1 (3 shifts/day)
    for (const loc of ['lodz', 'manufaktura'] as const) {
      expect(getDayDemand(loc, 1)).toEqual({ first: 1, second: 1, middle: 1 });
      expect(getDayDemand(loc, 3)).toEqual({ first: 1, second: 1, middle: 1 });
      expect(getDayDemand(loc, 4)).toEqual({ first: 1, second: 1, middle: 1 });
      expect(getDayDemand(loc, 5)).toEqual({ first: 1, second: 1, middle: 1 });
      expect(getDayDemand(loc, 0)).toEqual({ first: 1, second: 1, middle: 1 });
      // Sat -> 2/2/0 (4 shifts)
      expect(getDayDemand(loc, 6)).toEqual({ first: 2, second: 2, middle: 0 });
    }
  });

  it('Łódź Manufaktura shift times match spec (08:00-15:00 & 14:45-22:30)', () => {
    expect(SHIFT_TEMPLATES.manufaktura.first.start).toBe('08:00');
    expect(SHIFT_TEMPLATES.manufaktura.first.end).toBe('15:00');
    expect(SHIFT_TEMPLATES.manufaktura.second.start).toBe('14:45');
    expect(SHIFT_TEMPLATES.manufaktura.second.end).toBe('22:30');
  });
});

describe('Auto-scheduler constraints & XLSX roundtrip', () => {
  const buildTeam = (): Employee[] => [
    applyDefaultRulesToEmployee({
      id: 'iwona kawka',
      name: 'Iwona Kawka',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'viktoriia vaitykovska',
      name: 'Viktoriia Vaitykovska',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'natalia frankiewicz',
      name: 'Natalia Frankiewicz',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'oliwia gurska',
      name: 'Oliwia Gurska',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'wiktoria różańska',
      name: 'Wiktoria Różańska',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'valeriia ogrodnicha',
      name: 'Valeriia Ogrodnicha',
      homeLocation: 'arkadia',
      allowedLocations: ['arkadia', 'mokotow', 'lodz'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'anastasia lushnikova',
      name: 'Anastasia Lushnikova',
      homeLocation: 'mokotow',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'nadiia kravchenko',
      name: 'Nadiia Kravchenko',
      homeLocation: 'mokotow',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'mariia bilatchuk',
      name: 'Mariia Bilatchuk',
      homeLocation: 'mokotow',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'angelika nowicka',
      name: 'Angelika Nowicka',
      homeLocation: 'mokotow',
      allowedLocations: ['arkadia', 'mokotow'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'sofiia pshykova',
      name: 'Sofiia Pshykova',
      homeLocation: 'manufaktura',
      allowedLocations: ['lodz', 'manufaktura'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'hanna rosiak',
      name: 'Hanna Rosiak',
      homeLocation: 'lodz',
      allowedLocations: ['lodz'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'maja',
      name: 'Maja',
      homeLocation: 'lodz',
      allowedLocations: ['lodz'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'aleksandra',
      name: 'Aleksandra',
      homeLocation: 'lodz',
      allowedLocations: ['lodz'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'paulina',
      name: 'Paulina',
      homeLocation: 'lodz',
      allowedLocations: ['lodz'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'kinga',
      name: 'Kinga',
      homeLocation: 'manufaktura',
      allowedLocations: ['manufaktura'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'julia',
      name: 'Julia',
      homeLocation: 'manufaktura',
      allowedLocations: ['manufaktura'],
      active: true,
    }),
    applyDefaultRulesToEmployee({
      id: 'weronika',
      name: 'Weronika',
      homeLocation: 'manufaktura',
      allowedLocations: ['manufaktura'],
      active: true,
    }),
  ];

  it('fills 100% of open slots, respects locked shifts, days off, Mariia weekdays, and hour targets', () => {
    const days = getDaysInMonth('2026-12');
    const employees = buildTeam();

    const lockedShifts: ShiftEntry[] = [
      {
        employeeId: 'iwona kawka',
        date: '2026-12-02',
        location: 'arkadia',
        shiftType: 'first',
        start: '07:00',
        end: '15:00',
        hours: 8,
        origin: 'sheet',
        locked: true,
        isCrossLocation: false,
      },
      {
        employeeId: 'valeriia ogrodnicha',
        date: '2026-12-01',
        location: 'lodz',
        shiftType: 'second',
        start: '14:45',
        end: '21:30',
        hours: 6.75,
        origin: 'sheet',
        locked: true,
        isCrossLocation: false,
      },
    ];

    const marks: AvailabilityMark[] = [
      { employeeId: 'natalia frankiewicz', date: '2026-12-01', city: 'all', kind: 'day_off', fromSheet: true },
      { employeeId: 'natalia frankiewicz', date: '2026-12-08', city: 'all', kind: 'day_off', fromSheet: true },
      { employeeId: 'hanna rosiak', date: '2026-12-17', city: 'all', kind: 'day_off', fromSheet: true },
    ];

    const { shifts, report } = generateMonthSchedule({
      yearMonth: '2026-12',
      days,
      employees,
      existingShifts: lockedShifts,
      availabilityMarks: marks,
    });

    // Zero unfilled slots
    expect(report.unfilledSlots).toHaveLength(0);

    // Locked shifts preserved exactly
    expect(shifts.find((s) => s.employeeId === 'iwona kawka' && s.date === '2026-12-02')?.locked).toBe(true);
    expect(shifts.find((s) => s.employeeId === 'valeriia ogrodnicha' && s.date === '2026-12-01')?.location).toBe('lodz');

    // No double bookings (1 shift per employee per day)
    const seen = new Set<string>();
    for (const s of shifts) {
      const k = `${s.employeeId}__${s.date}`;
      expect(seen.has(k)).toBe(false);
      seen.add(k);
    }

    // Days off respected
    expect(shifts.some((s) => s.employeeId === 'natalia frankiewicz' && s.date === '2026-12-01')).toBe(false);
    expect(shifts.some((s) => s.employeeId === 'natalia frankiewicz' && s.date === '2026-12-08')).toBe(false);
    expect(shifts.some((s) => s.employeeId === 'hanna rosiak' && s.date === '2026-12-17')).toBe(false);

    // Closed holidays & non-trading Sunday not scheduled
    expect(shifts.some((s) => ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'].includes(s.date))).toBe(false);

    // Mariia Bilatchuk only on Thu(4), Fri(5), Sat(6), Sun(0)
    const dayByDate = Object.fromEntries(days.map((d) => [d.date, d]));
    for (const s of shifts.filter((x) => x.employeeId === 'mariia bilatchuk')) {
      expect([0, 4, 5, 6]).toContain(dayByDate[s.date].weekday);
    }

    // Iwona Kawka only works at Arkadia, never Mokotów
    expect(shifts.some((s) => s.employeeId === 'iwona kawka' && s.location === 'mokotow')).toBe(false);

    // Hour constraints
    expect(report.employeeSummaries['iwona kawka'].totalHours).toBeGreaterThanOrEqual(185);
    expect(report.employeeSummaries['anastasia lushnikova'].totalHours).toBeGreaterThanOrEqual(185);
    expect(report.employeeSummaries['valeriia ogrodnicha'].totalHours).toBeGreaterThanOrEqual(70);
    expect(report.employeeSummaries['valeriia ogrodnicha'].totalHours).toBeLessThanOrEqual(90);

    // Exported XLSX can be parsed back cleanly with colors intact
    const exportedWarsaw = buildScheduleXlsx({
      city: 'warsaw',
      yearMonth: '2026-12',
      days,
      employees,
      shifts,
      availabilityMarks: marks,
    });
    const parsedBack = parseScheduleXlsx(exportedWarsaw.buffer as ArrayBuffer, 'warsaw');
    expect(parsedBack.shifts.length).toBeGreaterThan(100);
    expect(
      parsedBack.availabilityMarks.some(
        (m) => m.employeeId === 'natalia frankiewicz' && m.date === '2026-12-01' && m.kind === 'day_off'
      )
    ).toBe(true);
  });
});
