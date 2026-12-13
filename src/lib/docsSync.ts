import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  ShiftEntry,
} from '../types/schedule';
import { buildColumnPlan, isShiftInCity } from './xlsxExporter';
import { extractGoogleSheetId, type SheetLayoutMeta } from './xlsxParser';

export interface PopulateCellEntry {
  row: number; // 1-based fallback row from parsed layout
  isoDate: string; // YYYY-MM-DD (matched against Column A in live sheet for safety)
  col: number; // 1-based start column (writes col & col+1; never touches col+2 formula)
  start: string; // HH:MM or '' when bgOnly
  end: string; // HH:MM or '' when bgOnly
  bg: string; // '#ffcccc' | '#ff00ff' | '#00ffff' | '#ffffff'
  bgOnly?: boolean;
}

export interface PopulateHeaderEntry {
  col: number; // 1-based start column in Row 2
  name: string;
}

export interface PopulateSheetTask {
  city: CityId;
  sheetId: string;
  sheetName: string;
  maxCol: number;
  headers: PopulateHeaderEntry[];
  entries: PopulateCellEntry[];
}

export interface PopulateSheetResult {
  city: CityId;
  sheetName: string;
  writtenShifts: number;
  coloredMarkers: number;
  headersAdded: number;
  skippedExisting: number;
}

export interface PopulateResponse {
  ok: boolean;
  error?: string;
  results?: PopulateSheetResult[];
}

/**
 * Builds the non-destructive ("fill empty cells only") update task for one city's Google Sheet.
 */
export function buildPopulateTaskForCity(params: {
  city: CityId;
  sheetUrl: string;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  layout?: SheetLayoutMeta | null;
}): PopulateSheetTask {
  const { city, sheetUrl, days, employees, shifts, availabilityMarks, layout } = params;
  const sheetId = extractGoogleSheetId(sheetUrl);
  if (!sheetId) {
    throw new Error(
      `Invalid ${city === 'warsaw' ? 'Warsaw' : 'Łódź'} Google Sheet editing link.`
    );
  }

  const { slots, maxCol } = buildColumnPlan(city, employees, layout);
  const sheetName = layout?.targetSheetName ?? 'Wszyscy grafik';

  const shiftMap = new Map<string, ShiftEntry>();
  for (const s of shifts) {
    shiftMap.set(`${s.employeeId}__${s.date}`, s);
  }

  const markMap = new Map<string, AvailabilityMark[]>();
  for (const m of availabilityMarks) {
    const k = `${m.employeeId}__${m.date}`;
    const arr = markMap.get(k) ?? [];
    arr.push(m);
    markMap.set(k, arr);
  }

  const headers: PopulateHeaderEntry[] = [];
  for (const slot of slots) {
    if (slot.kind === 'emp' && slot.employee && slot.isNewHeader) {
      headers.push({ col: slot.col, name: slot.employee.name });
    }
  }

  const firstSheetRow = (days.length > 0 && layout?.dateToRow[days[0].date]) || 3;
  const entries: PopulateCellEntry[] = [];

  days.forEach((day, idx) => {
    const row = layout?.dateToRow[day.date] ?? firstSheetRow + idx;

    for (const slot of slots) {
      if (slot.kind !== 'emp' || !slot.employee) continue;
      const emp = slot.employee;
      const shift = shiftMap.get(`${emp.id}__${day.date}`);
      const inCity = Boolean(shift) && isShiftInCity(shift, city);
      const inOtherCity = Boolean(shift) && !inCity;

      if (shift && inCity) {
        // Never re-write shifts that came straight from the input sheet untouched
        if (shift.origin === 'sheet') continue;

        const isCross = slot.homeSection
          ? shift.location !== slot.homeSection
          : shift.isCrossLocation;
        entries.push({
          row,
          isoDate: day.date,
          col: slot.col,
          start: shift.start,
          end: shift.end,
          bg: isCross ? '#ff00ff' : '#ffcccc',
        });
      } else if (inOtherCity && shift && shift.origin !== 'sheet') {
        // Dual-city employee scheduled in the other city -> mark empty cell cyan (#00ffff)
        entries.push({
          row,
          isoDate: day.date,
          col: slot.col,
          start: '',
          end: '',
          bg: '#00ffff',
          bgOnly: true,
        });
      } else {
        const marks = markMap.get(`${emp.id}__${day.date}`) ?? [];
        const hasManualDayOff = marks.some(
          (m) =>
            !m.fromSheet &&
            m.kind === 'day_off' &&
            (m.city === 'all' || m.city === city)
        );
        if (hasManualDayOff) {
          entries.push({
            row,
            isoDate: day.date,
            col: slot.col,
            start: '',
            end: '',
            bg: '#ffffff',
            bgOnly: true,
          });
        }
      }
    }
  });

  return {
    city,
    sheetId,
    sheetName,
    maxCol,
    headers,
    entries,
  };
}

/**
 * Sends the populate tasks to the user's deployed Google Apps Script Web App bridge.
 * Uses text/plain Content-Type to avoid CORS preflight OPTIONS failure on script.google.com.
 */
export async function populateToGoogleDocs(params: {
  appsScriptUrl: string;
  tasks: PopulateSheetTask[];
}): Promise<PopulateResponse> {
  const url = params.appsScriptUrl.trim();
  if (!url) {
    throw new Error(
      'Missing Google Apps Script Web App URL. Configure it once in the Settings tab.'
    );
  }
  if (!url.startsWith('https://script.google.com/')) {
    throw new Error(
      'Apps Script URL must start with "https://script.google.com/macros/s/.../exec".'
    );
  }

  const res = await fetch(url, {
    method: 'POST',
    mode: 'cors',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify({ tasks: params.tasks }),
  });

  if (!res.ok) {
    throw new Error(`Apps Script returned HTTP ${res.status} ${res.statusText}`);
  }

  const text = await res.text();
  try {
    const json = JSON.parse(text) as PopulateResponse;
    if (!json.ok) {
      throw new Error(json.error || 'Apps Script reported an unknown error.');
    }
    return json;
  } catch (err) {
    if (err instanceof SyntaxError) {
      throw new Error(
        'Apps Script did not return JSON. Make sure you deployed as Web App with "Who has access: Anyone".'
      );
    }
    throw err;
  }
}

/**
 * Copy-pasteable Google Apps Script code for 1-click Populate to Docs.
 * Strictly fills ONLY currently empty cells — never overwrites existing entries or formulas.
 */
export const APPS_SCRIPT_BRIDGE_CODE = `/**
 * WorkPlanner -> Google Sheets Bridge (Fill Empty Cells Only)
 * Deploy once:
 *   1. Open https://script.new
 *   2. Paste this code and click Deploy -> New deployment
 *   3. Select type: "Web app"
 *   4. Execute as: "Me" | Who has access: "Anyone"
 *   5. Copy the Web app URL (.../exec) into WorkPlanner Settings
 */
function doPost(e) {
  try {
    var payload = JSON.parse(e.postData.contents);
    var tasks = payload.tasks || [];
    var results = [];

    for (var t = 0; t < tasks.length; t++) {
      var task = tasks[t];
      var ss = SpreadsheetApp.openById(task.sheetId);
      var sheet = ss.getSheetByName(task.sheetName) || ss.getSheets()[0];
      var lastRow = Math.max(sheet.getLastRow(), 3);
      var maxCol = Math.max(task.maxCol || 2, sheet.getLastColumn(), 2);

      // Map YYYY-MM-DD in Column A to live 1-based row numbers
      var colAValues = sheet.getRange(1, 1, lastRow, 1).getValues();
      var tz = ss.getSpreadsheetTimeZone() || 'Europe/Warsaw';
      var dateToRow = {};
      for (var r = 2; r < colAValues.length; r++) {
        var cellVal = colAValues[r][0];
        if (cellVal instanceof Date && !isNaN(cellVal.getTime())) {
          var iso = Utilities.formatDate(cellVal, tz, 'yyyy-MM-dd');
          dateToRow[iso] = r + 1;
        } else if (typeof cellVal === 'string') {
          var m = cellVal.trim().match(/^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})$/);
          if (m) {
            var dd = ('0' + m[1]).slice(-2);
            var mm = ('0' + m[2]).slice(-2);
            dateToRow[m[3] + '-' + mm + '-' + dd] = r + 1;
          }
        }
      }

      var headersAdded = 0;
      var headers = task.headers || [];
      for (var h = 0; h < headers.length; h++) {
        var hdr = headers[h];
        var hdrCell = sheet.getRange(2, hdr.col);
        if (String(hdrCell.getDisplayValue() || '').trim() === '') {
          hdrCell.setValue(hdr.name);
          headersAdded++;
        }
      }

      var entries = task.entries || [];
      var writtenShifts = 0;
      var coloredMarkers = 0;
      var skippedExisting = 0;

      if (entries.length > 0) {
        // Resolve rows & batch-read target month window
        var minR = 999999;
        var maxR = 1;
        for (var i = 0; i < entries.length; i++) {
          var liveRow = dateToRow[entries[i].isoDate] || entries[i].row;
          entries[i]._liveRow = liveRow;
          if (liveRow < minR) minR = liveRow;
          if (liveRow > maxR) maxR = liveRow;
        }

        var numRows = maxR - minR + 1;
        var windowRange = sheet.getRange(minR, 1, numRows, maxCol);
        var displayGrid = windowRange.getDisplayValues();
        var bgGrid = windowRange.getBackgrounds();

        for (var j = 0; j < entries.length; j++) {
          var item = entries[j];
          var rIdx = item._liveRow - minR;
          var cIdx = item.col - 1;
          if (rIdx < 0 || rIdx >= numRows || cIdx < 0 || cIdx + 1 >= maxCol) continue;

          var curStart = String(displayGrid[rIdx][cIdx] || '').trim();
          var curEnd = String(displayGrid[rIdx][cIdx + 1] || '').trim();

          // SAFETY RULE: Never overwrite existing non-empty entries
          if (curStart !== '' || curEnd !== '') {
            skippedExisting++;
            continue;
          }

          var pairRange = sheet.getRange(item._liveRow, item.col, 1, 2);
          if (item.bgOnly) {
            var curBg = String(bgGrid[rIdx][cIdx] || '').toLowerCase();
            // Don't overwrite personal white day-off cells with cyan
            if (item.bg === '#00ffff' && curBg === '#ffffff') {
              skippedExisting++;
              continue;
            }
            pairRange.setBackground(item.bg);
            coloredMarkers++;
          } else {
            pairRange.setValues([[item.start, item.end]]);
            pairRange.setNumberFormat('HH:mm');
            pairRange.setBackground(item.bg);
            writtenShifts++;
          }
        }
      }

      results.push({
        city: task.city,
        sheetName: sheet.getName(),
        writtenShifts: writtenShifts,
        coloredMarkers: coloredMarkers,
        headersAdded: headersAdded,
        skippedExisting: skippedExisting
      });
    }

    SpreadsheetApp.flush();
    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, results: results }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}
`;
