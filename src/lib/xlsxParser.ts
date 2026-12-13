import { unzipSync } from 'fflate';
import type {
  AvailabilityMark,
  CityId,
  Employee,
  LocationId,
  ShiftEntry,
} from '../types/schedule';
import {
  applyDefaultRulesToEmployee,
  calcShiftHours,
  classifyShift,
  normalizeEmployeeId,
} from './rules';

export interface SheetLayoutMeta {
  rawBuffer: ArrayBuffer;
  targetSheetPath: string;
  targetSheetName: string;
  maxCol: number;
  dateCols: number[]; // e.g. [1, 54] in Warsaw, [1, 58] in Łódź
  sectionHeaders: Array<{ col: number; title: string; location: LocationId }>;
  employeeCols: Array<{ col: number; employeeId: string; homeSection: LocationId }>;
  blankBlockCols: number[]; // start col of unused 4-col employee blocks
  dateToRow: Record<string, number>; // YYYY-MM-DD -> 1-based Excel row index
}

export interface ParsedWorkbookData {
  sourceKind: 'warsaw' | 'lodz';
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  availableMonths: string[]; // YYYY-MM sorted
  sheetColorHints: Record<string, 'green' | 'yellow'>;
  layout: SheetLayoutMeta;
}

export interface MergedScheduleDataset {
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  availableMonths: string[];
  sheetColorHints: Record<string, 'green' | 'yellow'>;
}

export function extractGoogleSheetId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function buildGoogleSheetXlsxExportUrl(urlOrId: string): string {
  const id = extractGoogleSheetId(urlOrId);
  if (!id) {
    throw new Error(`Invalid Google Sheets URL or ID: "${urlOrId}"`);
  }
  return `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`;
}

export async function fetchGoogleSheetXlsx(urlOrId: string): Promise<ArrayBuffer> {
  const exportUrl = buildGoogleSheetXlsxExportUrl(urlOrId);
  const res = await fetch(exportUrl, { mode: 'cors', redirect: 'follow' });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google Sheet (${res.status} ${res.statusText})`);
  }
  const contentType = res.headers.get('content-type') || '';
  const buf = await res.arrayBuffer();
  // Quick ZIP signature check (PK\x03\x04) to detect HTML login redirects
  const header = new Uint8Array(buf.slice(0, 4));
  const isZip = header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
  if (!isZip) {
    throw new Error(
      `Google Sheet did not return an XLSX file (got "${contentType}"). Make sure sharing is set to "Anyone with the link -> Viewer".`
    );
  }
  return buf;
}

function colLettersToIndex(col: string): number {
  let idx = 0;
  for (let i = 0; i < col.length; i++) {
    idx = idx * 26 + (col.charCodeAt(i) - 64);
  }
  return idx;
}

function parseCellRef(ref: string): { row: number; col: number } {
  const match = ref.match(/^([A-Z]+)(\d+)$/);
  if (!match) return { row: 0, col: 0 };
  return {
    col: colLettersToIndex(match[1]),
    row: parseInt(match[2], 10),
  };
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 40000 || serial > 60000) return null;
  // Excel epoch: 1899-12-30 UTC
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000;
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function excelTimeToHHMM(raw: string | null): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Already HH:MM
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const [h, m] = trimmed.split(':').map(Number);
    if (h >= 0 && h <= 24 && m >= 0 && m < 60) {
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num >= 1.5) return null;
  const totalMins = Math.round(num * 24 * 60);
  if (totalMins === 0) return null;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

interface RawCell {
  val: string | null;
  fillRgb: string | null; // e.g. 'FFFFCCCC', 'FFFFFFFF', 'FFFF00FF', 'FF00FFFF', or null (no fill = visually white)
  patternType: string;
  hasFormula?: boolean;
}

function normalizeRgb(rgb: string | null): string | null {
  if (!rgb) return null;
  const up = rgb.toUpperCase();
  return up.length === 8 ? up.slice(2) : up; // strip alpha FF -> 6-char RRGGBB
}

function parseRgbChannels(rgb: string | null): [number, number, number] | null {
  const hex = normalizeRgb(rgb);
  if (!hex || hex.length !== 6) return null;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

function isWhiteOrNoFill(cell: RawCell | undefined): boolean {
  if (!cell) return true;
  if (cell.patternType === 'none' || cell.patternType === '') return true;
  const ch = parseRgbChannels(cell.fillRgb);
  if (!ch) return true;
  const [r, g, b] = ch;
  return r >= 245 && g >= 245 && b >= 245;
}

function isMagenta(cell: RawCell | undefined): boolean {
  const ch = parseRgbChannels(cell?.fillRgb ?? null);
  if (!ch) return false;
  const [r, g, b] = ch;
  // Matches pure #FF00FF as well as shifted shades like #FB00FF, #E000E0 (never light pink #FFCCCC)
  return r >= 180 && g <= 95 && b >= 180;
}

function isCyan(cell: RawCell | undefined): boolean {
  const ch = parseRgbChannels(cell?.fillRgb ?? null);
  if (!ch) return false;
  const [r, g, b] = ch;
  // Matches pure #00FFFF as well as shifted shades like #21FFFF
  return r <= 95 && g >= 190 && b >= 190;
}

function isGreen(cell: RawCell | undefined): boolean {
  const ch = parseRgbChannels(cell?.fillRgb ?? null);
  if (!ch) return false;
  const [r, g, b] = ch;
  // Matches light green trading Sunday fills (#D9EAD3, #D1E6C9, etc.)
  return g >= 180 && g > r + 10 && g > b + 10;
}

function isYellow(cell: RawCell | undefined): boolean {
  const ch = parseRgbChannels(cell?.fillRgb ?? null);
  if (!ch) return false;
  const [r, g, b] = ch;
  // Matches light yellow closed day fills (#FFFFCC, #FFFFC1, #FFF2CC)
  return r >= 235 && g >= 230 && b <= 215 && b >= 120;
}

function decodeXml(bytes: Uint8Array): Document {
  const text = new TextDecoder('utf-8').decode(bytes);
  return new DOMParser().parseFromString(text, 'application/xml');
}

function localElements(parent: Element | Document, localName: string): Element[] {
  return Array.from(parent.getElementsByTagName('*')).filter(
    (el) => el.localName === localName
  );
}

/**
 * Parses a downloaded Google Sheets .xlsx workbook (Warsaw or Port Łódź).
 */
export function parseScheduleXlsx(
  buffer: ArrayBuffer,
  sourceKind: 'warsaw' | 'lodz'
): ParsedWorkbookData {
  const files = unzipSync(new Uint8Array(buffer));

  // 1. Shared strings
  const sharedStrings: string[] = [];
  if (files['xl/sharedStrings.xml']) {
    const ssDoc = decodeXml(files['xl/sharedStrings.xml']);
    for (const si of localElements(ssDoc, 'si')) {
      const texts = localElements(si, 't').map((t) => t.textContent ?? '');
      sharedStrings.push(texts.join(''));
    }
  }

  // 2. Styles (fills + cellXfs)
  const fills: Array<{ patternType: string; rgb: string | null }> = [];
  const xfFillIds: number[] = [];
  if (files['xl/styles.xml']) {
    const stDoc = decodeXml(files['xl/styles.xml']);
    const fillsContainer = localElements(stDoc, 'fills')[0];
    if (fillsContainer) {
      for (const fillEl of Array.from(fillsContainer.children)) {
        const pf = Array.from(fillEl.children).find((c) => c.localName === 'patternFill');
        if (pf) {
          const patternType = pf.getAttribute('patternType') ?? 'none';
          const fg = Array.from(pf.children).find((c) => c.localName === 'fgColor');
          const rgb = fg?.getAttribute('rgb') ?? null;
          fills.push({ patternType, rgb });
        } else {
          fills.push({ patternType: 'none', rgb: null });
        }
      }
    }
    const xfsContainer = localElements(stDoc, 'cellXfs')[0];
    if (xfsContainer) {
      for (const xf of Array.from(xfsContainer.children)) {
        xfFillIds.push(parseInt(xf.getAttribute('fillId') ?? '0', 10));
      }
    }
  }

  // 3. Locate the main schedule sheet ('Wszyscy grafik' or first sheet)
  let targetSheetPath = 'xl/worksheets/sheet1.xml';
  let targetSheetName = 'Wszyscy grafik';
  if (files['xl/workbook.xml'] && files['xl/_rels/workbook.xml.rels']) {
    const wbDoc = decodeXml(files['xl/workbook.xml']);
    const relsDoc = decodeXml(files['xl/_rels/workbook.xml.rels']);
    const relMap = new Map<string, string>();
    for (const rel of localElements(relsDoc, 'Relationship')) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      if (id && target) relMap.set(id, target);
    }
    const sheets = localElements(wbDoc, 'sheet');
    const chosen =
      sheets.find((s) => (s.getAttribute('name') ?? '').toLowerCase().includes('grafik')) ??
      sheets[0];
    if (chosen) {
      targetSheetName = chosen.getAttribute('name') ?? targetSheetName;
      const rid =
        chosen.getAttribute('r:id') ??
        chosen.getAttributeNS(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'id'
        );
      if (rid && relMap.has(rid)) {
        const relTarget = relMap.get(rid)!.replace(/^\/+/, '');
        targetSheetPath = relTarget.startsWith('xl/') ? relTarget : `xl/${relTarget}`;
      }
    }
  }

  const sheetBytes = files[targetSheetPath];
  if (!sheetBytes) {
    throw new Error(`Worksheet "${targetSheetPath}" not found in XLSX archive.`);
  }

  const wsDoc = decodeXml(sheetBytes);
  const rows = new Map<number, Map<number, RawCell>>();

  for (const rowEl of localElements(wsDoc, 'row')) {
    const rIdx = parseInt(rowEl.getAttribute('r') ?? '0', 10);
    if (!rIdx) continue;
    const rowMap = new Map<number, RawCell>();
    for (const cEl of Array.from(rowEl.children)) {
      if (cEl.localName !== 'c') continue;
      const ref = cEl.getAttribute('r') ?? '';
      const { col } = parseCellRef(ref);
      if (!col) continue;

      const t = cEl.getAttribute('t') ?? '';
      const sIdx = parseInt(cEl.getAttribute('s') ?? '0', 10);
      const fillId = xfFillIds[sIdx] ?? 0;
      const fill = fills[fillId] ?? { patternType: 'none', rgb: null };

      let val: string | null = null;
      const vEl = Array.from(cEl.children).find((ch) => ch.localName === 'v');
      const fEl = Array.from(cEl.children).find((ch) => ch.localName === 'f');
      if (vEl && vEl.textContent != null) {
        if (t === 's') {
          val = sharedStrings[parseInt(vEl.textContent, 10)] ?? null;
        } else {
          val = vEl.textContent;
        }
      } else if (t === 'inlineStr') {
        val = localElements(cEl, 't')
          .map((x) => x.textContent ?? '')
          .join('');
      }

      rowMap.set(col, {
        val,
        fillRgb: fill.rgb,
        patternType: fill.patternType,
        hasFormula: Boolean(fEl),
      });
    }
    rows.set(rIdx, rowMap);
  }

  // 4. Parse Row 1 (Location sections) & Row 2 (Employee columns)
  const row1 = rows.get(1) ?? new Map<number, RawCell>();
  const row2 = rows.get(2) ?? new Map<number, RawCell>();

  // Detect column boundaries & section headers in Warsaw (ARKADIA / MOKOTÓW) & Łódź (Port Łódź / Manufaktura)
  let mokotowStartCol = 9999;
  let manufakturaStartCol = 9999;
  const sectionHeaders: Array<{ col: number; title: string; location: LocationId }> = [];

  for (const [col, cell] of Array.from(row1.entries()).sort((a, b) => a[0] - b[0])) {
    const rawTitle = (cell.val ?? '').trim();
    if (!rawTitle) continue;
    const label = rawTitle.toUpperCase();
    if (sourceKind === 'warsaw') {
      if (label.includes('MOKOT')) {
        mokotowStartCol = col;
        sectionHeaders.push({ col, title: rawTitle, location: 'mokotow' });
      } else if (label.includes('ARKAD')) {
        sectionHeaders.push({ col, title: rawTitle, location: 'arkadia' });
      }
    } else {
      if (label.includes('MANUF')) {
        manufakturaStartCol = col;
        sectionHeaders.push({ col, title: rawTitle, location: 'manufaktura' });
      } else if (label.includes('PORT') || label.includes('ŁÓD') || label.includes('LODZ')) {
        sectionHeaders.push({ col, title: rawTitle, location: 'lodz' });
      }
    }
  }

  interface EmployeeColMeta {
    employee: Employee;
    col: number;
    homeSection: LocationId;
  }

  const empCols: EmployeeColMeta[] = [];
  const dateCols: number[] = [];
  const sortedRow2Cols = Array.from(row2.keys()).sort((a, b) => a - b);

  for (const col of sortedRow2Cols) {
    const rawName = (row2.get(col)?.val ?? '').trim();
    if (!rawName) continue;
    if (rawName.toLowerCase().startsWith('dzień') || rawName.toLowerCase() === 'dzien') {
      dateCols.push(col);
      continue;
    }

    let sectionLoc: LocationId;
    let allowedLocations: LocationId[];
    if (sourceKind === 'lodz') {
      sectionLoc = col >= manufakturaStartCol ? 'manufaktura' : 'lodz';
      allowedLocations = ['lodz', 'manufaktura'];
    } else {
      sectionLoc = col >= mokotowStartCol ? 'mokotow' : 'arkadia';
      allowedLocations = ['arkadia', 'mokotow'];
    }

    const id = normalizeEmployeeId(rawName);
    const emp = applyDefaultRulesToEmployee({
      id,
      name: rawName,
      homeLocation: sectionLoc,
      allowedLocations,
      active: true,
      sheetColumns:
        sourceKind === 'warsaw'
          ? { warsaw: { section: sectionLoc as 'arkadia' | 'mokotow', colIndex: col } }
          : { lodz: { section: sectionLoc as 'lodz' | 'manufaktura', colIndex: col } },
    });

    empCols.push({ employee: emp, col, homeSection: sectionLoc });
  }

  // Detect maxCol and any unused 4-column employee blocks (e.g. blank Mokotów or blank Manufaktura slots)
  const allKnownCols = [
    ...dateCols,
    ...empCols.map((m) => m.col + 3),
    ...sectionHeaders.map((sh) => sh.col + 3),
  ];
  if (dateCols.length < 2) {
    // When there is no trailing Dzień column, also inspect the first date row for 4-col formula blocks (e.g. AB3=AA3-Z3)
    const sampleRow = rows.get(3);
    if (sampleRow) {
      for (const [col, cell] of sampleRow.entries()) {
        if (cell.hasFormula) {
          allKnownCols.push(col + 1); // formula is col+2 of 4-col block [start, end, hrs, sep], so block ends at formulaCol + 1
        }
      }
    }
  }
  const maxCol = allKnownCols.length > 0 ? Math.max(...allKnownCols) : 1;
  const dateColSet = new Set(dateCols);
  const empColSet = new Set(empCols.map((m) => m.col));
  const blankBlockCols: number[] = [];
  let scanCol = 1;
  while (scanCol <= maxCol) {
    if (dateColSet.has(scanCol)) {
      scanCol += 1;
    } else if (empColSet.has(scanCol)) {
      scanCol += 4;
    } else if (scanCol + 3 <= maxCol) {
      blankBlockCols.push(scanCol);
      scanCol += 4;
    } else {
      scanCol += 1;
    }
  }

  // 5. Parse all date rows
  const shifts: ShiftEntry[] = [];
  const availabilityMarks: AvailabilityMark[] = [];
  const monthSet = new Set<string>();
  const sheetColorHints: Record<string, 'green' | 'yellow'> = {};
  const dateToRow: Record<string, number> = {};
  const city: CityId = sourceKind === 'lodz' ? 'lodz' : 'warsaw';

  const sortedRowIndices = Array.from(rows.keys())
    .filter((r) => r >= 3)
    .sort((a, b) => a - b);

  for (const rIdx of sortedRowIndices) {
    const rowMap = rows.get(rIdx)!;
    const dateCell = rowMap.get(1);
    if (!dateCell?.val) continue;

    const isoDate = excelSerialToIsoDate(Number(dateCell.val));
    if (!isoDate) continue;

    dateToRow[isoDate] = rIdx;
    monthSet.add(isoDate.slice(0, 7));

    // Check row-level green (trading Sunday) or yellow (closed day) hints
    let greenCount = 0;
    let yellowCount = 0;
    let whiteCount = 0;
    let shiftCountOnRow = 0;

    for (const meta of empCols) {
      const startCell = rowMap.get(meta.col);
      const endCell = rowMap.get(meta.col + 1);
      if (isGreen(startCell)) greenCount++;
      if (isYellow(startCell)) yellowCount++;

      const startTime = excelTimeToHHMM(startCell?.val ?? null);
      const endTime = excelTimeToHHMM(endCell?.val ?? null);

      if (startTime && endTime) {
        shiftCountOnRow++;
        const crossLoc = isMagenta(startCell) || isMagenta(endCell);
        let actualLocation: LocationId = meta.homeSection;
        if (crossLoc) {
          if (sourceKind === 'warsaw') {
            actualLocation = meta.homeSection === 'arkadia' ? 'mokotow' : 'arkadia';
          } else {
            actualLocation = meta.homeSection === 'lodz' ? 'manufaktura' : 'lodz';
          }
        }
        const hours = calcShiftHours(startTime, endTime);
        if (hours > 0) {
          shifts.push({
            employeeId: meta.employee.id,
            date: isoDate,
            location: actualLocation,
            shiftType: classifyShift(startTime, endTime),
            start: startTime,
            end: endTime,
            hours,
            origin: 'sheet',
            locked: true,
            isCrossLocation: crossLoc,
          });
        }
      } else {
        // No shift entered in this column on this day
        if (isCyan(startCell) || isCyan(endCell)) {
          availabilityMarks.push({
            employeeId: meta.employee.id,
            date: isoDate,
            city,
            kind: 'other_city',
            fromSheet: true,
          });
        } else if (isWhiteOrNoFill(startCell) && isWhiteOrNoFill(endCell)) {
          whiteCount++;
          availabilityMarks.push({
            employeeId: meta.employee.id,
            date: isoDate,
            city,
            kind: 'day_off',
            fromSheet: true,
          });
        }
      }
    }

    if (greenCount >= 2) {
      sheetColorHints[isoDate] = 'green';
    } else if (yellowCount >= Math.max(2, Math.floor(empCols.length * 0.6)) && shiftCountOnRow === 0) {
      sheetColorHints[isoDate] = 'yellow';
    } else if (whiteCount === empCols.length && shiftCountOnRow === 0) {
      // Whole row completely blank/white (e.g. Dec 24-26 Christmas holidays) — don't treat individual cells as personal days off
      // Remove the marks we just added for this row if every employee was white
      for (let i = availabilityMarks.length - 1; i >= 0; i--) {
        if (availabilityMarks[i].date === isoDate && availabilityMarks[i].city === city) {
          availabilityMarks.splice(i, 1);
        } else if (availabilityMarks[i].date !== isoDate) {
          break;
        }
      }
    }
  }

  return {
    sourceKind,
    employees: empCols.map((m) => m.employee),
    shifts,
    availabilityMarks,
    availableMonths: Array.from(monthSet).sort(),
    sheetColorHints,
    layout: {
      rawBuffer: buffer.slice(0),
      targetSheetPath,
      targetSheetName,
      maxCol,
      dateCols,
      sectionHeaders,
      employeeCols: empCols.map((m) => ({
        col: m.col,
        employeeId: m.employee.id,
        homeSection: m.homeSection,
      })),
      blankBlockCols,
      dateToRow,
    },
  };
}

/**
 * Merges Warsaw and Łódź (Port Łódź + Manufaktura) parsed workbooks into a single unified dataset.
 */
export function mergeWorkbooks(
  warsaw: ParsedWorkbookData | null,
  lodz: ParsedWorkbookData | null
): MergedScheduleDataset {
  const empMap = new Map<string, Employee>();

  const addEmployees = (list: Employee[]) => {
    for (const emp of list) {
      const existing = empMap.get(emp.id);
      if (!existing) {
        empMap.set(emp.id, { ...emp, allowedLocations: [...emp.allowedLocations] });
      } else {
        const mergedLocs = Array.from(
          new Set<LocationId>([...existing.allowedLocations, ...emp.allowedLocations])
        );
        empMap.set(
          emp.id,
          applyDefaultRulesToEmployee({
            ...existing,
            allowedLocations: mergedLocs,
            sheetColumns: {
              ...existing.sheetColumns,
              ...emp.sheetColumns,
            },
          })
        );
      }
    }
  };

  if (warsaw) addEmployees(warsaw.employees);
  if (lodz) addEmployees(lodz.employees);

  // Merge shifts (prevent duplicate same-employee same-date if both somehow had entries)
  const shifts: ShiftEntry[] = [];
  const shiftKeySet = new Set<string>();
  for (const src of [warsaw, lodz]) {
    if (!src) continue;
    for (const s of src.shifts) {
      const key = `${s.employeeId}__${s.date}`;
      if (!shiftKeySet.has(key)) {
        shiftKeySet.add(key);
        shifts.push(s);
      }
    }
  }

  // Merge availability marks
  // Single-city employees: scope 'all'; dual-city employees (Valeriia, Sofiia): keep city scope
  const availabilityMarks: AvailabilityMark[] = [];
  for (const src of [warsaw, lodz]) {
    if (!src) continue;
    for (const mark of src.availabilityMarks) {
      const emp = empMap.get(mark.employeeId);
      const hasLodz =
        emp &&
        (emp.allowedLocations.includes('lodz') || emp.allowedLocations.includes('manufaktura'));
      const hasWarsaw =
        emp &&
        (emp.allowedLocations.includes('arkadia') || emp.allowedLocations.includes('mokotow'));
      const isDualCity = Boolean(hasLodz && hasWarsaw);
      availabilityMarks.push({
        ...mark,
        city: isDualCity ? mark.city : 'all',
      });
    }
  }

  const monthSet = new Set<string>();
  warsaw?.availableMonths.forEach((m) => monthSet.add(m));
  lodz?.availableMonths.forEach((m) => monthSet.add(m));

  const sheetColorHints: Record<string, 'green' | 'yellow'> = {
    ...(lodz?.sheetColorHints ?? {}),
    ...(warsaw?.sheetColorHints ?? {}),
  };

  return {
    employees: Array.from(empMap.values()),
    shifts,
    availabilityMarks,
    availableMonths: Array.from(monthSet).sort(),
    sheetColorHints,
  };
}
