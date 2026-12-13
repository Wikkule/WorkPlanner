export type LocationId = 'arkadia' | 'mokotow' | 'lodz' | 'manufaktura';
export type CityId = 'warsaw' | 'lodz';
export type ShiftType = 'first' | 'second' | 'middle' | 'custom';

export interface ShiftTemplate {
  type: Exclude<ShiftType, 'custom'>;
  label: string;
  start: string; // HH:MM
  end: string;   // HH:MM
  hours: number;
}

export interface DayDemand {
  first: number;
  second: number;
  middle: number;
}

export interface Employee {
  id: string;              // normalized lowercase key
  name: string;            // display name (trimmed)
  homeLocation: LocationId;
  allowedLocations: LocationId[];
  isManager?: boolean;
  active: boolean;
  minHours?: number;       // monthly target min hours
  maxHours?: number;       // monthly hard max hours
  allowedWeekdays?: number[]; // JS getDay(): 0=Sun, 1=Mon, ..., 6=Sat
  sheetColumns?: {
    warsaw?: { section: 'arkadia' | 'mokotow'; colIndex: number };
    lodz?: { section: 'lodz' | 'manufaktura'; colIndex: number };
  };
}

export type ShiftOrigin = 'sheet' | 'manual' | 'generated';

export interface ShiftEntry {
  employeeId: string;
  date: string;            // YYYY-MM-DD
  location: LocationId;    // actual workplace location
  shiftType: ShiftType;
  start: string;           // HH:MM
  end: string;             // HH:MM
  hours: number;
  origin: ShiftOrigin;
  locked: boolean;         // true for imported sheet shifts or manually pinned shifts
  isCrossLocation: boolean; // magenta in Warsaw sheet (working at other Warsaw point)
}

export type CellMarkerKind = 'day_off' | 'other_city';

export interface AvailabilityMark {
  employeeId: string;
  date: string;            // YYYY-MM-DD
  city: CityId | 'all';    // white in Warsaw sheet -> 'warsaw', white in Łódź sheet -> 'lodz', manual global -> 'all'
  kind: CellMarkerKind;    // 'day_off' (white) or 'other_city' (cyan)
  fromSheet: boolean;
}

export interface DayInfo {
  date: string;            // YYYY-MM-DD
  dayOfMonth: number;
  weekday: number;         // 0=Sun..6=Sat
  isSunday: boolean;
  isTradingSunday: boolean;
  holidayName?: string;
  isOpen: boolean;         // whether stores are open this day
  sheetColorHint?: 'green' | 'yellow' | null;
}

export interface UnfilledSlot {
  date: string;
  location: LocationId;
  shiftType: Exclude<ShiftType, 'custom'>;
  reason: string;
}

export interface EmployeeHourSummary {
  employeeId: string;
  lockedHours: number;
  generatedHours: number;
  totalHours: number;
  shiftCount: number;
  minHours?: number;
  maxHours?: number;
  status: 'ok' | 'under_min' | 'over_max';
}

export interface SolverReport {
  totalRequiredSlots: number;
  lockedSlotsCovered: number;
  generatedSlotsFilled: number;
  unfilledSlots: UnfilledSlot[];
  employeeSummaries: Record<string, EmployeeHourSummary>;
  durationMs: number;
  warnings: string[];
}

export interface SheetSources {
  warsawUrl?: string;
  lodzUrl?: string;
  appsScriptUrl?: string;
}
