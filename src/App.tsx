import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  RefreshCw,
  Sparkles,
  Users,
  Settings,
  LayoutGrid,
  CheckCircle2,
  AlertTriangle,
  Eraser,
  Copy,
  Check,
  Shuffle,
  ExternalLink,
  X,
  UploadCloud,
} from 'lucide-react';
import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  EmployeeHourSummary,
  LocationId,
  SheetSources,
  ShiftEntry,
  SolverReport,
} from './types/schedule';
import { ALL_LOCATIONS, formatHours, getDayDemand } from './lib/rules';
import { getDaysInMonth, MONTH_NAMES_EN } from './lib/polishCalendar';
import {
  fetchGoogleSheetXlsx,
  mergeWorkbooks,
  parseScheduleXlsx,
  type ParsedWorkbookData,
} from './lib/xlsxParser';
import { generateMonthSchedule } from './lib/scheduler';
import {
  buildGoogleSheetsClipboardPayload,
  buildScheduleXlsx,
  copyScheduleToGoogleSheets,
} from './lib/xlsxExporter';
import {
  buildPopulateTaskForCity,
  populateToGoogleDocs,
  type PopulateSheetResult,
} from './lib/docsSync';
import { ScheduleGrid } from './components/ScheduleGrid';
import { CoverageView } from './components/CoverageView';
import { EmployeesPanel } from './components/EmployeesPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { CellEditorModal } from './components/CellEditorModal';

type TabId = 'grid' | 'coverage' | 'employees' | 'settings';

const STORAGE_SOURCES_KEY = 'workplanner_sources_v1';
const STORAGE_EMP_OVERRIDES_KEY = 'workplanner_emp_overrides_v1';
const STORAGE_ACTIVE_LOCATIONS_KEY = 'workplanner_active_locations_v1';

function shiftMonth(yearMonth: string, delta: number): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatMonthTitle(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  return `${MONTH_NAMES_EN[(m - 1) % 12]} ${y}`;
}

function loadSavedSources(): SheetSources {
  try {
    const raw = localStorage.getItem(STORAGE_SOURCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SheetSources>;
      return {
        warsawUrl: parsed.warsawUrl,
        lodzUrl: parsed.lodzUrl,
        appsScriptUrl: parsed.appsScriptUrl,
      };
    }
  } catch {
    // ignore
  }
  return {};
}

function loadActiveLocations(): LocationId[] {
  try {
    const raw = localStorage.getItem(STORAGE_ACTIVE_LOCATIONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocationId[];
      const valid = parsed.filter((l) => ALL_LOCATIONS.includes(l));
      if (valid.length > 0) return valid;
    }
  } catch {
    // ignore
  }
  return [...ALL_LOCATIONS];
}

function loadEmployeeOverrides(): Record<string, Partial<Employee>> {
  try {
    const raw = localStorage.getItem(STORAGE_EMP_OVERRIDES_KEY);
    if (raw) return JSON.parse(raw) as Record<string, Partial<Employee>>;
  } catch {
    // ignore
  }
  return {};
}

export default function App() {
  const [sources, setSources] = useState<SheetSources>(loadSavedSources);
  const [activeLocations, setActiveLocations] = useState<LocationId[]>(loadActiveLocations);
  const [activeTab, setActiveTab] = useState<TabId>('grid');
  const [locationFilter, setLocationFilter] = useState<'all' | LocationId>('all');

  // Default to current month or next upcoming month (Dec 2026 in real data)
  const [yearMonth, setYearMonth] = useState<string>('2026-12');

  const warsawWbRef = useRef<ParsedWorkbookData | null>(null);
  const lodzWbRef = useRef<ParsedWorkbookData | null>(null);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [shifts, setShifts] = useState<ShiftEntry[]>([]);
  const [availabilityMarks, setAvailabilityMarks] = useState<AvailabilityMark[]>([]);
  const [sheetColorHints, setSheetColorHints] = useState<Record<string, 'green' | 'yellow'>>({});
  const [dayOverrides, setDayOverrides] = useState<Record<string, boolean>>({});

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [lastReport, setLastReport] = useState<SolverReport | null>(null);
  const [seed, setSeed] = useState<number>(1337);

  const [editingCell, setEditingCell] = useState<{
    employee: Employee;
    day: DayInfo;
    viewCity: CityId;
  } | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [copiedCity, setCopiedCity] = useState<CityId | null>(null);
  const [pasteInfo, setPasteInfo] = useState<{
    city: CityId;
    sheetName: string;
    startCell: string;
    endCell: string;
    sheetUrl?: string;
  } | null>(null);
  const [isPopulating, setIsPopulating] = useState(false);
  const [populateResult, setPopulateResult] = useState<{
    results: PopulateSheetResult[];
    error?: string;
  } | null>(null);

  const applyMergedDataset = useCallback(
    (warsawWb: ParsedWorkbookData | null, lodzWb: ParsedWorkbookData | null) => {
      const merged = mergeWorkbooks(warsawWb, lodzWb);
      const overrides = loadEmployeeOverrides();
      const hydratedEmployees = merged.employees.map((e) =>
        overrides[e.id] ? { ...e, ...overrides[e.id] } : e
      );
      setEmployees(hydratedEmployees);
      setShifts(merged.shifts);
      setAvailabilityMarks(merged.availabilityMarks);
      setSheetColorHints(merged.sheetColorHints);
      setLastReport(null);
    },
    []
  );

  const syncFromGoogleSheets = useCallback(
    async (src: SheetSources = sources) => {
      setIsSyncing(true);
      setSyncError(null);
      try {
        const [warsawResult, lodzResult] = await Promise.allSettled([
          src.warsawUrl ? fetchGoogleSheetXlsx(src.warsawUrl) : Promise.resolve(null),
          src.lodzUrl ? fetchGoogleSheetXlsx(src.lodzUrl) : Promise.resolve(null),
        ]);

        const errors: string[] = [];
        let wParsed: ParsedWorkbookData | null = warsawWbRef.current;
        let lParsed: ParsedWorkbookData | null = lodzWbRef.current;

        if (warsawResult.status === 'fulfilled' && warsawResult.value) {
          wParsed = parseScheduleXlsx(warsawResult.value, 'warsaw');
          warsawWbRef.current = wParsed;
        } else if (warsawResult.status === 'rejected') {
          errors.push(`Warsaw sheet: ${warsawResult.reason?.message ?? warsawResult.reason}`);
        }

        if (lodzResult.status === 'fulfilled' && lodzResult.value) {
          lParsed = parseScheduleXlsx(lodzResult.value, 'lodz');
          lodzWbRef.current = lParsed;
        } else if (lodzResult.status === 'rejected') {
          errors.push(`Port Łódź sheet: ${lodzResult.reason?.message ?? lodzResult.reason}`);
        }

        if (wParsed || lParsed) {
          applyMergedDataset(wParsed, lParsed);
          setLastSyncedAt(
            new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          );
        }
        if (errors.length > 0) {
          setSyncError(errors.join(' | '));
        }
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : String(err));
      } finally {
        setIsSyncing(false);
      }
    },
    [sources, applyMergedDataset]
  );

  // Auto-sync live Google Sheets on first load
  useEffect(() => {
    void syncFromGoogleSheets(sources);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const days = useMemo(
    () => getDaysInMonth(yearMonth, dayOverrides, sheetColorHints),
    [yearMonth, dayOverrides, sheetColorHints]
  );

  const monthPrefix = `${yearMonth}-`;
  const monthShifts = useMemo(
    () => shifts.filter((s) => s.date.startsWith(monthPrefix)),
    [shifts, monthPrefix]
  );
  const monthMarks = useMemo(
    () => availabilityMarks.filter((m) => m.date.startsWith(monthPrefix)),
    [availabilityMarks, monthPrefix]
  );

  // Invalidate the "paste this into Google Sheets" banner whenever the displayed
  // schedule changes underneath it, since the copied TSV would no longer match.
  useEffect(() => {
    setPasteInfo(null);
  }, [yearMonth, monthShifts, monthMarks]);

  // Live employee hour summaries (always up to date even after manual edits)
  const employeeSummaries = useMemo(() => {
    const map: Record<string, EmployeeHourSummary> = {};
    for (const emp of employees) {
      const empShifts = monthShifts.filter((s) => s.employeeId === emp.id);
      const lockedHours = empShifts
        .filter((s) => s.locked)
        .reduce((acc, s) => acc + s.hours, 0);
      const generatedHours = empShifts
        .filter((s) => !s.locked)
        .reduce((acc, s) => acc + s.hours, 0);
      const totalHours = Math.round((lockedHours + generatedHours) * 100) / 100;

      let status: EmployeeHourSummary['status'] = 'ok';
      if (emp.active && emp.minHours !== undefined && totalHours < emp.minHours - 0.01) {
        status = 'under_min';
      } else if (emp.active && emp.maxHours !== undefined && totalHours > emp.maxHours + 0.01) {
        status = 'over_max';
      }
      map[emp.id] = {
        employeeId: emp.id,
        lockedHours: Math.round(lockedHours * 100) / 100,
        generatedHours: Math.round(generatedHours * 100) / 100,
        totalHours,
        shiftCount: empShifts.length,
        minHours: emp.minHours,
        maxHours: emp.maxHours,
        status,
      };
    }
    return map;
  }, [employees, monthShifts]);

  // Live coverage stats for KPI strip
  const coverageStats = useMemo(() => {
    let required = 0;
    let filled = 0;
    const locs: LocationId[] = activeLocations.length > 0 ? activeLocations : ALL_LOCATIONS;
    for (const day of days) {
      if (!day.isOpen) continue;
      for (const loc of locs) {
        const d = getDayDemand(loc, day.weekday);
        const req = d.first + d.middle + d.second;
        required += req;
        const count = monthShifts.filter(
          (s) => s.date === day.date && s.location === loc
        ).length;
        filled += Math.min(req, count);
      }
    }
    return { required, filled };
  }, [days, monthShifts, activeLocations]);

  const handleAutoGenerate = (newSeed?: number) => {
    const useSeed = newSeed ?? seed;
    const { shifts: solvedMonthShifts, report } = generateMonthSchedule({
      yearMonth,
      days,
      employees,
      existingShifts: monthShifts,
      availabilityMarks: monthMarks,
      activeLocations,
      seed: useSeed,
    });

    setShifts((prev) => [
      ...prev.filter((s) => !s.date.startsWith(monthPrefix)),
      ...solvedMonthShifts,
    ]);
    setLastReport(report);
  };

  const handleClearGenerated = () => {
    setShifts((prev) =>
      prev.filter((s) => !s.date.startsWith(monthPrefix) || s.locked)
    );
    setLastReport(null);
  };

  const handleSaveShift = (nextShift: ShiftEntry) => {
    setShifts((prev) => [
      ...prev.filter(
        (s) => !(s.employeeId === nextShift.employeeId && s.date === nextShift.date)
      ),
      nextShift,
    ]);
  };

  const handleRemoveShift = (employeeId: string, date: string) => {
    setShifts((prev) =>
      prev.filter((s) => !(s.employeeId === employeeId && s.date === date))
    );
  };

  const handleSetDayOff = (
    employeeId: string,
    date: string,
    city: CityId | 'all',
    enabled: boolean
  ) => {
    setAvailabilityMarks((prev) => {
      const filtered = prev.filter(
        (m) =>
          !(
            m.employeeId === employeeId &&
            m.date === date &&
            m.kind === 'day_off' &&
            (city === 'all' || m.city === city || m.city === 'all')
          )
      );
      if (!enabled) return filtered;
      return [
        ...filtered,
        { employeeId, date, city, kind: 'day_off', fromSheet: false },
      ];
    });
  };

  const handleToggleDayOpen = (date: string) => {
    const cur = days.find((d) => d.date === date);
    if (!cur) return;
    setDayOverrides((prev) => ({ ...prev, [date]: !cur.isOpen }));
  };

  const handleUpdateEmployee = (updated: Employee) => {
    setEmployees((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    const overrides = loadEmployeeOverrides();
    overrides[updated.id] = {
      active: updated.active,
      homeLocation: updated.homeLocation,
      allowedLocations: updated.allowedLocations,
      allowedWeekdays: updated.allowedWeekdays,
      minHours: updated.minHours,
      maxHours: updated.maxHours,
    };
    try {
      localStorage.setItem(STORAGE_EMP_OVERRIDES_KEY, JSON.stringify(overrides));
    } catch {
      // ignore
    }
  };

  const handleAddEmployee = (emp: Employee) => {
    setEmployees((prev) => [...prev, emp]);
  };

  const handleUpdateSources = (next: SheetSources) => {
    setSources(next);
    try {
      localStorage.setItem(STORAGE_SOURCES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    void syncFromGoogleSheets(next);
  };

  const handleUpdateActiveLocations = (next: LocationId[]) => {
    setActiveLocations(next);
    try {
      localStorage.setItem(STORAGE_ACTIVE_LOCATIONS_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleUploadXlsx = async (file: File, kind: 'warsaw' | 'lodz') => {
    try {
      setSyncError(null);
      const buf = await file.arrayBuffer();
      const parsed = parseScheduleXlsx(buf, kind);
      if (kind === 'warsaw') warsawWbRef.current = parsed;
      else lodzWbRef.current = parsed;
      applyMergedDataset(warsawWbRef.current, lodzWbRef.current);
      setLastSyncedAt(`File: ${file.name}`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadXlsx = (city: CityId) => {
    const bytes = buildScheduleXlsx({
      city,
      yearMonth,
      days,
      employees,
      shifts: monthShifts,
      availabilityMarks: monthMarks,
    });
    const blob = new Blob([bytes as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grafik-${city}-${yearMonth}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setExportOpen(false);
  };

  const handleCopyTsv = async (city: CityId) => {
    const wb = city === 'warsaw' ? warsawWbRef.current : lodzWbRef.current;
    const layout = wb?.layout ?? null;
    const payload = buildGoogleSheetsClipboardPayload({
      city,
      days,
      employees,
      shifts: monthShifts,
      availabilityMarks: monthMarks,
      layout,
    });
    await copyScheduleToGoogleSheets(payload);
    setCopiedCity(city);
    setPasteInfo({
      city,
      sheetName: layout?.targetSheetName ?? 'Wszyscy grafik',
      startCell: payload.targetStartCell,
      endCell: payload.targetEndCell,
      sheetUrl: city === 'warsaw' ? sources.warsawUrl : sources.lodzUrl,
    });
    setTimeout(() => setCopiedCity(null), 2000);
    setExportOpen(false);
  };

  const handlePopulateToDocs = async () => {
    if (!sources.appsScriptUrl) {
      setPopulateResult({
        results: [],
        error: 'Missing Google Apps Script Web App URL. Configure it once in the Settings tab.',
      });
      setExportOpen(false);
      return;
    }

    setIsPopulating(true);
    setPopulateResult(null);
    try {
      const tasks = (['warsaw', 'lodz'] as CityId[]).flatMap((city) => {
        const sheetUrl = city === 'warsaw' ? sources.warsawUrl : sources.lodzUrl;
        if (!sheetUrl) return [];
        const wb = city === 'warsaw' ? warsawWbRef.current : lodzWbRef.current;
        return [
          buildPopulateTaskForCity({
            city,
            sheetUrl,
            days,
            employees,
            shifts: monthShifts,
            availabilityMarks: monthMarks,
            layout: wb?.layout ?? null,
          }),
        ];
      });

      if (tasks.length === 0) {
        setPopulateResult({
          results: [],
          error: 'No Google Sheet editing links configured in Settings.',
        });
        return;
      }

      const response = await populateToGoogleDocs({
        appsScriptUrl: sources.appsScriptUrl,
        tasks,
      });
      setPopulateResult({ results: response.results ?? [] });
    } catch (err) {
      setPopulateResult({
        results: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsPopulating(false);
      setExportOpen(false);
    }
  };

  const keyTargets = useMemo(() => {
    return employees.filter((e) => e.minHours !== undefined || e.maxHours !== undefined);
  }, [employees]);

  const generatedCount = monthShifts.filter((s) => s.origin === 'generated').length;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Brand + Month Switcher */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h1 className="text-sm font-bold text-slate-900 leading-none">WorkPlanner</h1>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Arkadia • Mokotów • Port Łódź
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 rounded-xl p-0.5 border border-slate-200">
              <button
                onClick={() => {
                  setYearMonth((ym) => shiftMonth(ym, -1));
                  setLastReport(null);
                }}
                className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:shadow-2xs transition"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-bold text-slate-800 min-w-[116px] text-center">
                {formatMonthTitle(yearMonth)}
              </span>
              <button
                onClick={() => {
                  setYearMonth((ym) => shiftMonth(ym, 1));
                  setLastReport(null);
                }}
                className="p-1.5 rounded-lg text-slate-600 hover:bg-white hover:shadow-2xs transition"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void syncFromGoogleSheets()}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              title="Re-fetch live data from both Google Sheets"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin text-indigo-600' : ''}`} />
              <span>{isSyncing ? 'Syncing…' : lastSyncedAt ? `Synced ${lastSyncedAt}` : 'Sync Sheets'}</span>
            </button>

            <button
              onClick={() => handleAutoGenerate()}
              disabled={employees.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 shadow-xs disabled:opacity-40 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Generate
            </button>

            {generatedCount > 0 && (
              <>
                <button
                  onClick={() => {
                    const nextSeed = seed + 17;
                    setSeed(nextSeed);
                    handleAutoGenerate(nextSeed);
                  }}
                  title="Generate an alternative balanced variation"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-semibold hover:bg-indigo-100"
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  Shuffle
                </button>
                <button
                  onClick={handleClearGenerated}
                  title="Remove auto-generated shifts (keeps all locked/sheet shifts)"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  Clear AI
                </button>
              </>
            )}

            {/* Export Dropdown */}
            <div className="relative">
              <button
                onClick={() => setExportOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="w-3.5 h-3.5" />
                Export
              </button>
              {exportOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setExportOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-white shadow-lg border border-slate-200 py-1.5 z-40 text-xs">
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Download Color-Coded .xlsx
                    </div>
                    <button
                      onClick={() => handleDownloadXlsx('warsaw')}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Warsaw (Arkadia + Mokotów)</span>
                      <Download className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <button
                      onClick={() => handleDownloadXlsx('lodz')}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Port Łódź</span>
                      <Download className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Copy for Google Sheets (TSV)
                    </div>
                    <button
                      onClick={() => void handleCopyTsv('warsaw')}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Copy Warsaw Table</span>
                      {copiedCity === 'warsaw' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    <button
                      onClick={() => void handleCopyTsv('lodz')}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between"
                    >
                      <span>Copy Port Łódź Table</span>
                      {copiedCity === 'lodz' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      1-Click Write-Back
                    </div>
                    <button
                      onClick={() => void handlePopulateToDocs()}
                      disabled={isPopulating}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between disabled:opacity-50"
                      title="Fills only currently empty shift cells in your linked Google Sheets — never overwrites existing entries"
                    >
                      <span>{isPopulating ? 'Populating…' : 'Populate to Docs'}</span>
                      <UploadCloud
                        className={`w-3.5 h-3.5 text-slate-400 ${isPopulating ? 'animate-pulse' : ''}`}
                      />
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-4 space-y-4">
        {/* Missing Sheet URLs Alert */}
        {(!sources.warsawUrl || !sources.lodzUrl) && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <div>
              <div className="font-semibold">
                No Google Sheet URL configured
                {!sources.warsawUrl && !sources.lodzUrl
                  ? ' for Warsaw or Port Łódź'
                  : !sources.warsawUrl
                    ? ' for Warsaw'
                    : ' for Port Łódź'}
              </div>
              <div className="mt-0.5 opacity-90">
                WorkPlanner stores no sheet links by default — paste your own in the{' '}
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="underline font-medium hover:text-amber-700"
                >
                  Settings
                </button>{' '}
                tab (or upload a local <code>.xlsx</code> there) before syncing or generating a schedule.
              </div>
            </div>
          </div>
        )}

        {/* Sync Error Alert */}
        {syncError && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <div>
              <div className="font-semibold">Could not sync one or more Google Sheets</div>
              <div className="mt-0.5 opacity-90">{syncError}</div>
              <div className="mt-1 text-rose-700">
                Tip: Check sharing settings (&quot;Anyone with the link → Viewer&quot;) or upload the local <code>.xlsx</code> in the <strong>Settings</strong> tab.
              </div>
            </div>
          </div>
        )}

        {/* Paste-Back Instructions After Copy */}
        {pasteInfo && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2.5">
            <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <div className="flex-1">
              <div className="font-semibold">
                Copied {pasteInfo.city === 'warsaw' ? 'Warsaw' : 'Port Łódź'} table — paste it into Google Sheets
              </div>
              <div className="mt-0.5 opacity-90">
                Open the <strong>{pasteInfo.sheetName}</strong> tab, click cell{' '}
                <code className="px-1 py-0.5 rounded bg-emerald-100 font-mono">{pasteInfo.startCell}</code>, then{' '}
                <kbd className="px-1 py-0.5 rounded bg-white border border-emerald-300 font-mono">Ctrl/Cmd+V</kbd>.
                This fills through <code className="px-1 py-0.5 rounded bg-emerald-100 font-mono">{pasteInfo.endCell}</code>{' '}
                and overwrites those cells with colors &amp; formulas intact — Google Sheets will warn you before overwriting existing data; confirm to proceed.
              </div>
              {pasteInfo.sheetUrl && (
                <a
                  href={pasteInfo.sheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 text-emerald-700 font-medium hover:underline"
                >
                  Open the sheet <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <button
              onClick={() => setPasteInfo(null)}
              className="p-1 rounded hover:bg-emerald-100 text-emerald-600"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Populate to Docs Result */}
        {populateResult && (
          <div
            className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              populateResult.error
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            {populateResult.error ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            ) : (
              <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            )}
            <div className="flex-1">
              <div className="font-semibold">
                {populateResult.error ? 'Could not populate Google Sheets' : 'Populated Google Sheets'}
              </div>
              {populateResult.error && (
                <div className="mt-0.5 opacity-90">{populateResult.error}</div>
              )}
              {!populateResult.error &&
                populateResult.results.map((r) => (
                  <div key={r.city} className="mt-0.5 opacity-90">
                    <strong>{r.city === 'warsaw' ? 'Warsaw' : 'Port Łódź'}</strong> ({r.sheetName}):{' '}
                    {r.writtenShifts} shift{r.writtenShifts === 1 ? '' : 's'} written,{' '}
                    {r.coloredMarkers} marker{r.coloredMarkers === 1 ? '' : 's'} colored,{' '}
                    {r.headersAdded} header{r.headersAdded === 1 ? '' : 's'} added
                    {r.skippedExisting > 0 && (
                      <> — {r.skippedExisting} cell{r.skippedExisting === 1 ? '' : 's'} already had data and were left untouched</>
                    )}
                    .
                  </div>
                ))}
            </div>
            <button
              onClick={() => setPopulateResult(null)}
              className={`p-1 rounded ${
                populateResult.error ? 'hover:bg-rose-100 text-rose-600' : 'hover:bg-emerald-100 text-emerald-600'
              }`}
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* KPI & Constraint Summary Strip */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Coverage Pill */}
          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold ${
              coverageStats.filled >= coverageStats.required && coverageStats.required > 0
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-white border-slate-200 text-slate-700'
            }`}
          >
            {coverageStats.filled >= coverageStats.required && coverageStats.required > 0 ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            )}
            <span>
              Coverage: {coverageStats.filled} / {coverageStats.required} shifts
            </span>
          </div>

          {/* Key Employee Target Badges */}
          {keyTargets.map((emp) => {
            const sum = employeeSummaries[emp.id];
            if (!sum) return null;
            const ok = sum.status === 'ok';
            const rangeStr =
              emp.minHours !== undefined && emp.maxHours !== undefined
                ? `${emp.minHours}–${emp.maxHours}h`
                : emp.minHours !== undefined
                  ? `≥${emp.minHours}h`
                  : `≤${emp.maxHours}h`;
            return (
              <div
                key={emp.id}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs ${
                  ok
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <span className="font-semibold">{emp.name.split(' ')[0]}:</span>
                <span className="tabular-nums font-bold">{formatHours(sum.totalHours)}</span>
                <span className="text-[10px] opacity-70">({rangeStr})</span>
              </div>
            );
          })}

          {lastReport && (
            <span className="text-[11px] text-slate-400 ml-auto">
              Solved in {lastReport.durationMs}ms ({lastReport.generatedSlotsFilled} shifts added)
            </span>
          )}
        </div>

        {/* Solver Warnings if any */}
        {lastReport && lastReport.warnings.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
              Solver Notes
            </div>
            <ul className="list-disc list-inside space-y-0.5 text-[11px]">
              {lastReport.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Navigation Tabs & Location Filter */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
            {(
              [
                { id: 'grid', label: 'Schedule Grid', icon: LayoutGrid },
                { id: 'coverage', label: 'Daily Coverage', icon: CheckCircle2 },
                { id: 'employees', label: `Employees (${employees.length})`, icon: Users },
                { id: 'settings', label: 'Settings & Rules', icon: Settings },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  activeTab === id
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'grid' && (
            <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200 text-xs">
              {(
                [
                  { id: 'all', label: 'All 4 Locations' },
                  { id: 'arkadia', label: 'Arkadia' },
                  { id: 'mokotow', label: 'Mokotów' },
                  { id: 'lodz', label: 'Port Łódź' },
                  { id: 'manufaktura', label: 'Łódź Manufaktura' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  onClick={() => setLocationFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition ${
                    locationFilter === f.id
                      ? 'bg-indigo-100 text-indigo-800'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Active Tab View */}
        {activeTab === 'grid' && (
          <ScheduleGrid
            days={days}
            employees={employees}
            shifts={monthShifts}
            availabilityMarks={monthMarks}
            summaries={employeeSummaries}
            locationFilter={locationFilter}
            onCellClick={(employee, day, viewCity) =>
              setEditingCell({ employee, day, viewCity })
            }
            onToggleDayOpen={handleToggleDayOpen}
          />
        )}

        {activeTab === 'coverage' && (
          <CoverageView
            days={days}
            employees={employees}
            shifts={monthShifts}
            activeLocations={activeLocations}
          />
        )}

        {activeTab === 'employees' && (
          <EmployeesPanel
            employees={employees}
            summaries={employeeSummaries}
            onUpdateEmployee={handleUpdateEmployee}
            onAddEmployee={handleAddEmployee}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsPanel
            sources={sources}
            onUpdateSources={handleUpdateSources}
            activeLocations={activeLocations}
            onUpdateActiveLocations={handleUpdateActiveLocations}
            onSyncNow={() => void syncFromGoogleSheets()}
            onUploadXlsx={(f, k) => void handleUploadXlsx(f, k)}
            onResetAll={() => {
              localStorage.removeItem(STORAGE_EMP_OVERRIDES_KEY);
              setDayOverrides({});
              void syncFromGoogleSheets();
            }}
            isSyncing={isSyncing}
          />
        )}
      </main>

      {/* Cell Editor Modal */}
      {editingCell && (
        <CellEditorModal
          employee={editingCell.employee}
          day={editingCell.day}
          viewCity={editingCell.viewCity}
          shift={monthShifts.find(
            (s) =>
              s.employeeId === editingCell.employee.id && s.date === editingCell.day.date
          )}
          marks={monthMarks.filter(
            (m) =>
              m.employeeId === editingCell.employee.id && m.date === editingCell.day.date
          )}
          onSaveShift={handleSaveShift}
          onRemoveShift={handleRemoveShift}
          onSetDayOff={handleSetDayOff}
          onClose={() => setEditingCell(null)}
        />
      )}
    </div>
  );
}
