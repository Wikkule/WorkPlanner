import type {
  CityId,
  DayDemand,
  Employee,
  LocationId,
  ShiftTemplate,
  ShiftType,
} from '../types/schedule';

export const ALL_LOCATIONS: LocationId[] = ['arkadia', 'mokotow', 'lodz', 'manufaktura'];

export const LOCATION_META: Record<
  LocationId,
  { id: LocationId; name: string; shortName: string; city: CityId }
> = {
  arkadia: { id: 'arkadia', name: 'Arkadia', shortName: 'ARK', city: 'warsaw' },
  mokotow: { id: 'mokotow', name: 'Mokotów', shortName: 'MOK', city: 'warsaw' },
  lodz: { id: 'lodz', name: 'Port Łódź', shortName: 'PORT', city: 'lodz' },
  manufaktura: { id: 'manufaktura', name: 'Łódź Manufaktura', shortName: 'MANU', city: 'lodz' },
};

export const SHIFT_TEMPLATES: Record<LocationId, Record<Exclude<ShiftType, 'custom'>, ShiftTemplate>> = {
  arkadia: {
    first: { type: 'first', label: '1st', start: '07:00', end: '15:00', hours: 8.0 },
    second: { type: 'second', label: '2nd', start: '14:45', end: '22:30', hours: 7.75 },
    middle: { type: 'middle', label: 'Mid', start: '12:00', end: '21:00', hours: 9.0 },
  },
  mokotow: {
    first: { type: 'first', label: '1st', start: '07:00', end: '15:00', hours: 8.0 },
    second: { type: 'second', label: '2nd', start: '14:45', end: '22:30', hours: 7.75 },
    middle: { type: 'middle', label: 'Mid', start: '12:00', end: '21:00', hours: 9.0 },
  },
  lodz: {
    first: { type: 'first', label: '1st', start: '08:00', end: '15:00', hours: 7.0 },
    second: { type: 'second', label: '2nd', start: '14:45', end: '21:30', hours: 6.75 },
    middle: { type: 'middle', label: 'Mid', start: '12:00', end: '20:00', hours: 8.0 },
  },
  manufaktura: {
    first: { type: 'first', label: '1st', start: '08:00', end: '15:00', hours: 7.0 },
    second: { type: 'second', label: '2nd', start: '14:45', end: '22:30', hours: 7.75 },
    middle: { type: 'middle', label: 'Mid', start: '12:00', end: '21:00', hours: 9.0 },
  },
};

/**
 * Returns whether a shift at `shiftLocation` should be rendered in magenta (cross-location)
 * relative to the employee's physical column section in that city's Google Sheet (or homeLocation fallback).
 */
export function isSheetCrossLocation(emp: Employee, shiftLocation: LocationId): boolean {
  const city = LOCATION_META[shiftLocation].city;
  if (city === 'warsaw') {
    const baseSection =
      emp.sheetColumns?.warsaw?.section ??
      (emp.homeLocation === 'arkadia' || emp.homeLocation === 'mokotow'
        ? emp.homeLocation
        : undefined);
    return baseSection !== undefined && baseSection !== shiftLocation;
  }
  const baseSection =
    emp.sheetColumns?.lodz?.section ??
    (emp.homeLocation === 'lodz' || emp.homeLocation === 'manufaktura'
      ? emp.homeLocation
      : undefined);
  return baseSection !== undefined && baseSection !== shiftLocation;
}

/**
 * Returns required headcount per shift type for a given location & JS weekday (0=Sun..6=Sat).
 * - Arkadia & Mokotów:
 *     Mon(1), Tue(2), Sun(0): 1 first, 1 second, 1 middle
 *     Wed(3), Thu(4), Fri(5), Sat(6): 2 first, 2 second, 0 middle
 * - Port Łódź & Łódź Manufaktura:
 *     Mon(1), Tue(2), Wed(3), Thu(4), Fri(5), Sun(0): 1 first, 1 second, 1 middle (3 shifts)
 *     Sat(6): 2 first, 2 second, 0 middle (4 shifts)
 */
export function getDayDemand(location: LocationId, weekday: number): DayDemand {
  if (location === 'lodz' || location === 'manufaktura') {
    if (weekday === 6) {
      return { first: 2, second: 2, middle: 0 };
    }
    return { first: 1, second: 1, middle: 1 };
  }
  // Arkadia & Mokotów
  if (weekday === 3 || weekday === 4 || weekday === 5 || weekday === 6) {
    return { first: 2, second: 2, middle: 0 };
  }
  return { first: 1, second: 1, middle: 1 };
}

export function normalizeEmployeeId(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function parseTimeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function calcShiftHours(start: string, end: string): number {
  const s = parseTimeToMinutes(start);
  const e = parseTimeToMinutes(end);
  if (e <= s) return 0;
  return Math.round(((e - s) / 60) * 100) / 100;
}

/**
 * Classifies an arbitrary start-end time into 'first' | 'second' | 'middle' | 'custom'.
 */
export function classifyShift(start: string, end: string): ShiftType {
  const sMin = parseTimeToMinutes(start);
  const eMin = parseTimeToMinutes(end);
  if (eMin <= sMin) return 'custom';

  // Morning / 1st shift: starts before 10:30
  if (sMin < 10 * 60 + 30) return 'first';
  // Middle shift: starts between 10:30 and 13:30
  if (sMin <= 13 * 60 + 30) return 'middle';
  // Afternoon / 2nd shift: starts after 13:30
  return 'second';
}

export function formatHours(hours: number): string {
  const totalMins = Math.round(hours * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m === 0 ? `${h}h` : `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatHoursColon(hours: number): string {
  const totalMins = Math.round(hours * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export interface DefaultEmployeeRule {
  minHours?: number;
  maxHours?: number;
  allowedWeekdays?: number[];
  isManager?: boolean;
  allLocations?: boolean;
  onlyLocations?: LocationId[];
  preferredHomeLocation?: LocationId;
  extraLocations?: LocationId[];
}

/**
 * Known business rules per employee (matched by normalized name prefix/exact).
 * - Iwona Kawka: min 185h, max 200h, Arkadia only (not Mokotów)
 * - Anastasia Lushnikova: min 185h, max 200h
 * - Valeriia Ogrodnicha: 70h–90h, manager, available at all 4 locations (including Port Łódź & Manufaktura)
 * - Sofiia Pshykova: min 145h, max 200h, mostly working at Łódź Manufaktura
 * - Mariia Bilatchuk: Thu–Sun only, max 200h (special condition, no 145h min)
 * - Everyone else: min 145h, max 200h
 */
export function getDefaultEmployeeRule(normalizedName: string): DefaultEmployeeRule {
  if (normalizedName.includes('iwona kawka')) {
    return {
      minHours: 185,
      maxHours: 200,
      onlyLocations: ['arkadia'],
      preferredHomeLocation: 'arkadia',
    };
  }
  if (normalizedName.includes('anastasia lushnikova')) {
    return { minHours: 185, maxHours: 200 };
  }
  if (normalizedName.includes('valeriia ogrodnicha')) {
    return { minHours: 70, maxHours: 90, isManager: true, allLocations: true };
  }
  if (normalizedName.includes('sofiia pshykova')) {
    return {
      minHours: 145,
      maxHours: 200,
      preferredHomeLocation: 'manufaktura',
      extraLocations: ['lodz', 'manufaktura'],
    };
  }
  if (normalizedName.includes('mariia bilatchuk')) {
    // Thursday (4), Friday (5), Saturday (6), Sunday (0)
    return { allowedWeekdays: [0, 4, 5, 6], maxHours: 200 };
  }
  return { minHours: 145, maxHours: 200 };
}

export function applyDefaultRulesToEmployee(emp: Employee): Employee {
  const rule = getDefaultEmployeeRule(emp.id);
  let allowed = new Set<LocationId>(emp.allowedLocations);
  if (rule.allLocations) {
    for (const loc of ALL_LOCATIONS) allowed.add(loc);
  }
  if (rule.extraLocations) {
    for (const loc of rule.extraLocations) allowed.add(loc);
  }
  if (rule.onlyLocations) {
    allowed = new Set<LocationId>(rule.onlyLocations);
  }
  return {
    ...emp,
    homeLocation: rule.preferredHomeLocation ?? emp.homeLocation,
    isManager: rule.isManager ?? emp.isManager,
    minHours: emp.minHours ?? rule.minHours,
    maxHours: emp.maxHours ?? rule.maxHours,
    allowedWeekdays: emp.allowedWeekdays ?? rule.allowedWeekdays,
    allowedLocations: Array.from(allowed),
  };
}
