import type { DayInfo } from '../types/schedule';

/**
 * Computes Easter Sunday date for a given year (Butcher-Meeus algorithm).
 */
export function getEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

export function formatIsoDateUTC(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysUTC(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86400000);
}

/**
 * Returns Polish statutory public holidays (dni ustawowo wolne od pracy) for a year.
 * Includes Dec 24 (Wigilia) starting from 2025 per Polish law amendment.
 */
export function getPolishHolidays(year: number): Map<string, string> {
  const map = new Map<string, string>();
  const easter = getEasterSunday(year);

  const add = (iso: string, name: string) => map.set(iso, name);

  add(`${year}-01-01`, 'Nowy Rok');
  add(`${year}-01-06`, 'Trzech Króli');
  add(formatIsoDateUTC(easter), 'Wielkanoc');
  add(formatIsoDateUTC(addDaysUTC(easter, 1)), 'Poniedziałek Wielkanocny');
  add(`${year}-05-01`, 'Święto Pracy');
  add(`${year}-05-03`, 'Święto Konstytucji 3 Maja');
  add(formatIsoDateUTC(addDaysUTC(easter, 49)), 'Zielone Świątki');
  add(formatIsoDateUTC(addDaysUTC(easter, 60)), 'Boże Ciało');
  add(`${year}-08-15`, 'Wniebowzięcie NMP');
  add(`${year}-11-01`, 'Wszystkich Świętych');
  add(`${year}-11-11`, 'Święto Niepodległości');
  if (year >= 2025) {
    add(`${year}-12-24`, 'Wigilia Bożego Narodzenia');
  }
  add(`${year}-12-25`, 'Boże Narodzenie (1. dzień)');
  add(`${year}-12-26`, 'Boże Narodzenie (2. dzień)');

  return map;
}

function getLastSundayOfMonth(year: number, monthIndex0: number): string {
  const lastDay = new Date(Date.UTC(year, monthIndex0 + 1, 0));
  const diff = lastDay.getUTCDay(); // 0=Sun..6=Sat
  return formatIsoDateUTC(addDaysUTC(lastDay, -diff));
}

/**
 * Computes Polish trading Sundays (niedziele handlowe) for a given year.
 * Rules (2025+):
 *  - Last Sunday of January
 *  - Sunday immediately before Easter (Palm Sunday)
 *  - Last Sunday of April
 *  - Last Sunday of June
 *  - Last Sunday of August
 *  - Three consecutive Sundays preceding Christmas Eve (Dec 24)
 *    (For years < 2025: two consecutive Sundays preceding Dec 25)
 */
export function getTradingSundays(year: number): Set<string> {
  const result = new Set<string>();
  const holidays = getPolishHolidays(year);
  const easter = getEasterSunday(year);

  const candidates = [
    getLastSundayOfMonth(year, 0),                    // Jan
    formatIsoDateUTC(addDaysUTC(easter, -7)),         // Palm Sunday
    getLastSundayOfMonth(year, 3),                    // Apr
    getLastSundayOfMonth(year, 5),                    // Jun
    getLastSundayOfMonth(year, 7),                    // Aug
  ];

  // December trading Sundays before Christmas Eve (2025+: 3 Sundays before Dec 24)
  const refDate = new Date(Date.UTC(year, 11, year >= 2025 ? 24 : 25));
  const refDow = refDate.getUTCDay(); // 0=Sun
  const daysBackToPrevSunday = refDow === 0 ? 7 : refDow;
  const lastTradingSun = addDaysUTC(refDate, -daysBackToPrevSunday);
  const decCount = year >= 2025 ? 3 : 2;
  for (let i = 0; i < decCount; i++) {
    candidates.push(formatIsoDateUTC(addDaysUTC(lastTradingSun, -7 * i)));
  }

  for (const iso of candidates) {
    if (!holidays.has(iso)) {
      result.add(iso);
    }
  }
  return result;
}

export function getDaysInMonth(
  yearMonth: string,
  dayOverrides?: Record<string, boolean>,
  sheetColorHints?: Record<string, 'green' | 'yellow'>
): DayInfo[] {
  const [yStr, mStr] = yearMonth.split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  const holidays = getPolishHolidays(year);
  const tradingSundays = getTradingSundays(year);

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days: DayInfo[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(Date.UTC(year, month - 1, d));
    const iso = formatIsoDateUTC(dt);
    const weekday = dt.getUTCDay();
    const isSunday = weekday === 0;
    const holidayName = holidays.get(iso);
    const hint = sheetColorHints?.[iso] ?? null;

    // Trading Sunday by Polish law OR explicit green hint on a Sunday
    const isTradingSunday = isSunday && (tradingSundays.has(iso) || hint === 'green');

    let isOpen = !holidayName && (!isSunday || isTradingSunday);
    if (hint === 'yellow') {
      isOpen = false;
    }
    if (dayOverrides && iso in dayOverrides) {
      isOpen = dayOverrides[iso];
    }

    days.push({
      date: iso,
      dayOfMonth: d,
      weekday,
      isSunday,
      isTradingSunday,
      holidayName,
      isOpen,
      sheetColorHint: hint,
    });
  }

  return days;
}

export const WEEKDAY_SHORT_PL = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];
export const WEEKDAY_SHORT_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
