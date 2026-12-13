import { zipSync } from 'fflate';
import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  LocationId,
  ShiftEntry,
} from '../types/schedule';
import { parseTimeToMinutes } from './rules';
import type { SheetLayoutMeta } from './xlsxParser';

function xmlEscape(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function colIndexToLetters(col: number): string {
  let n = col;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function isoDateToExcelSerial(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d);
  const epoch = Date.UTC(1899, 11, 30);
  return Math.round((utc - epoch) / 86400000);
}

function isoDateToPl(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function hhmmToExcelFraction(hhmm: string): number {
  return parseTimeToMinutes(hhmm) / (24 * 60);
}

export interface ExportColumnSlot {
  kind: 'date' | 'emp' | 'blank_block';
  col: number; // 1-indexed start column
  employee?: Employee;
  homeSection?: LocationId;
  isNewHeader?: boolean; // true when a UI-added employee is placed into a previously blank 4-col block
}

/**
 * Resolves the exact column plan matching the original Google Sheet layout
 * (including trailing Dzień column, section boundaries like Z1=MOKOTÓW / Z1=Manufaktura,
 * and unused 4-column employee blocks).
 */
export function buildColumnPlan(
  city: CityId,
  employees: Employee[],
  layout?: SheetLayoutMeta | null
): {
  slots: ExportColumnSlot[];
  maxCol: number;
  sectionHeaders: Array<{ col: number; title: string; location: LocationId }>;
} {
  const empById = new Map(employees.map((e) => [e.id, e]));

  if (layout && layout.employeeCols.length > 0) {
    const slots: ExportColumnSlot[] = [];
    const dateSet = new Set(layout.dateCols);
    const empMap = new Map(layout.employeeCols.map((ec) => [ec.col, ec]));
    const inLayoutIds = new Set(layout.employeeCols.map((ec) => ec.employeeId));

    // Determine secondary section boundary column (e.g. Z=26 for MOKOTÓW or Manufaktura)
    const secondLoc: LocationId = city === 'warsaw' ? 'mokotow' : 'manufaktura';
    const firstLoc: LocationId = city === 'warsaw' ? 'arkadia' : 'lodz';
    const secondHeader = layout.sectionHeaders.find((sh) => sh.location === secondLoc);
    const secondStartCol = secondHeader?.col ?? 9999;

    // Find any active UI-added employees for this city who are not yet in the sheet's Row 2
    const extraCityEmps = employees.filter((e) => {
      if (inLayoutIds.has(e.id)) return false;
      if (city === 'warsaw') {
        return e.homeLocation === 'arkadia' || e.homeLocation === 'mokotow';
      }
      return e.homeLocation === 'lodz' || e.homeLocation === 'manufaktura';
    });

    // Assign extra UI employees into matching blankBlockCols if available
    const blankAssignment = new Map<number, Employee>();
    const unplacedExtras: Employee[] = [];
    for (const extra of extraCityEmps) {
      const wantSecond = extra.homeLocation === secondLoc;
      const candidateCol =
        layout.blankBlockCols.find(
          (bc) =>
            !blankAssignment.has(bc) &&
            (wantSecond ? bc >= secondStartCol : bc < secondStartCol)
        ) ?? layout.blankBlockCols.find((bc) => !blankAssignment.has(bc));
      if (candidateCol !== undefined) {
        blankAssignment.set(candidateCol, extra);
      } else {
        unplacedExtras.push(extra);
      }
    }

    const blankSet = new Set(layout.blankBlockCols);
    let col = 1;
    while (col <= layout.maxCol) {
      if (dateSet.has(col)) {
        // If there are still unplaced extra employees and we reached the trailing Dzień col, insert them before it
        if (col > 1 && unplacedExtras.length > 0) {
          // handled after loop if needed, or keep exact sheet width when blank blocks exist
        }
        slots.push({ kind: 'date', col });
        col += 1;
      } else if (empMap.has(col)) {
        const ec = empMap.get(col)!;
        const emp = empById.get(ec.employeeId);
        if (emp) {
          slots.push({ kind: 'emp', col, employee: emp, homeSection: ec.homeSection });
        } else {
          slots.push({ kind: 'blank_block', col, homeSection: ec.homeSection });
        }
        col += 4;
      } else if (blankSet.has(col)) {
        const assignedExtra = blankAssignment.get(col);
        const blockSection: LocationId = col >= secondStartCol ? secondLoc : firstLoc;
        if (assignedExtra) {
          slots.push({
            kind: 'emp',
            col,
            employee: assignedExtra,
            homeSection: blockSection,
            isNewHeader: true,
          });
        } else {
          slots.push({ kind: 'blank_block', col, homeSection: blockSection });
        }
        col += 4;
      } else {
        col += 1;
      }
    }

    let finalMaxCol = layout.maxCol;
    for (const extra of unplacedExtras) {
      const startCol = finalMaxCol + 1;
      slots.push({
        kind: 'emp',
        col: startCol,
        employee: extra,
        homeSection: extra.homeLocation,
        isNewHeader: true,
      });
      finalMaxCol += 4;
    }

    const sectionHeaders =
      layout.sectionHeaders.length > 0
        ? layout.sectionHeaders
        : [
            {
              col: 2,
              title: city === 'warsaw' ? 'ARKADIA' : 'Port Łódź',
              location: firstLoc,
            },
          ];

    return { slots, maxCol: finalMaxCol, sectionHeaders };
  }

  // Fallback layout when no original workbook was parsed (matches real Google Sheets structure:
  // Col A = Dzień, Section 1 employees, Section 2 employees, trailing Dzień col)
  const sections: Array<{ title: string; location: LocationId; list: Employee[] }> =
    city === 'warsaw'
      ? [
          {
            title: 'ARKADIA',
            location: 'arkadia',
            list: employees.filter(
              (e) =>
                e.sheetColumns?.warsaw?.section === 'arkadia' ||
                (!e.sheetColumns?.warsaw && e.homeLocation === 'arkadia')
            ),
          },
          {
            title: 'MOKOTÓW',
            location: 'mokotow',
            list: employees.filter(
              (e) =>
                e.sheetColumns?.warsaw?.section === 'mokotow' ||
                (!e.sheetColumns?.warsaw &&
                  e.homeLocation !== 'arkadia' &&
                  (e.homeLocation === 'mokotow' || e.allowedLocations.includes('mokotow')))
            ),
          },
        ]
      : [
          {
            title: 'Port Łódź',
            location: 'lodz',
            list: employees.filter(
              (e) =>
                e.sheetColumns?.lodz?.section === 'lodz' ||
                (!e.sheetColumns?.lodz &&
                  (e.homeLocation === 'lodz' ||
                    (e.homeLocation !== 'manufaktura' && e.allowedLocations.includes('lodz'))))
            ),
          },
          {
            title: 'Manufaktura',
            location: 'manufaktura',
            list: employees.filter(
              (e) =>
                e.sheetColumns?.lodz?.section === 'manufaktura' ||
                (!e.sheetColumns?.lodz && e.homeLocation === 'manufaktura')
            ),
          },
        ];

  const slots: ExportColumnSlot[] = [{ kind: 'date', col: 1 }];
  const sectionHeaders: Array<{ col: number; title: string; location: LocationId }> = [];
  let curCol = 2;
  for (const sec of sections) {
    if (sec.list.length > 0 || sec.location === 'arkadia' || sec.location === 'lodz') {
      sectionHeaders.push({ col: curCol, title: sec.title, location: sec.location });
    }
    for (const emp of sec.list) {
      slots.push({ kind: 'emp', col: curCol, employee: emp, homeSection: sec.location });
      curCol += 4;
    }
  }
  slots.push({ kind: 'date', col: curCol });
  return { slots, maxCol: curCol, sectionHeaders };
}

export function isShiftInCity(shift: ShiftEntry | undefined, city: CityId): shift is ShiftEntry {
  if (!shift) return false;
  if (city === 'lodz') return shift.location === 'lodz' || shift.location === 'manufaktura';
  return shift.location === 'arkadia' || shift.location === 'mokotow';
}

export interface ClipboardSchedulePayload {
  tsv: string;
  html: string;
  targetStartCell: string; // e.g. "A192"
  targetEndCell: string;   // e.g. "BG222"
  rowCount: number;
  colCount: number;
}

/**
 * Builds both Google-Sheets-ready HTML (with exact colors & live formulas) and plain TSV
 * aligned 1:1 with the source Google Sheet columns and row numbers so pasting into A{startRow}
 * never breaks column alignment or daily/monthly SUM formulas.
 */
export function buildGoogleSheetsClipboardPayload(params: {
  city: CityId;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  layout?: SheetLayoutMeta | null;
}): ClipboardSchedulePayload {
  const { city, days, employees, shifts, availabilityMarks, layout } = params;
  const { slots, maxCol } = buildColumnPlan(city, employees, layout);

  const shiftMap = new Map<string, ShiftEntry>();
  for (const s of shifts) shiftMap.set(`${s.employeeId}__${s.date}`, s);

  const markMap = new Map<string, AvailabilityMark[]>();
  for (const m of availabilityMarks) {
    const k = `${m.employeeId}__${m.date}`;
    const arr = markMap.get(k) ?? [];
    arr.push(m);
    markMap.set(k, arr);
  }

  // Determine starting row in Google Sheet (e.g. row 192 for Dec 2026 in Warsaw, row 34 in Łódź)
  const firstSheetRow =
    (days.length > 0 && layout?.dateToRow[days[0].date]) || 3;

  const tsvLines: string[] = [];
  const htmlRows: string[] = [];

  days.forEach((day, idx) => {
    const sheetRow = layout?.dateToRow[day.date] ?? firstSheetRow + idx;
    const dateText = isoDateToPl(day.date);

    // Dense 1-indexed arrays of cell text & HTML for 1..maxCol
    const tsvCells: string[] = new Array(maxCol).fill('');
    const htmlCells: string[] = new Array(maxCol).fill('<td></td>');

    const setCell = (col1: number, text: string, bg: string, bold = false) => {
      tsvCells[col1 - 1] = text;
      const style = `background-color:${bg};${bold ? 'font-weight:bold;' : ''}border:1px solid #d9d9d9;text-align:center;`;
      htmlCells[col1 - 1] = `<td style="${style}">${xmlEscape(text)}</td>`;
    };

    const dateBg = day.isTradingSunday
      ? '#d9ead3'
      : !day.isOpen
        ? '#ffffcc'
        : '#ffff99';
    const hrsBg = day.isTradingSunday
      ? '#d9ead3'
      : !day.isOpen
        ? '#ffffcc'
        : '#ff9999';

    for (const slot of slots) {
      if (slot.kind === 'date') {
        setCell(slot.col, dateText, dateBg, false);
        continue;
      }

      const cStart = colIndexToLetters(slot.col);
      const cEnd = colIndexToLetters(slot.col + 1);
      const formula = `=${cEnd}${sheetRow}-${cStart}${sheetRow}`;

      if (slot.kind === 'blank_block') {
        const emptyBg = !day.isOpen ? '#ffffcc' : day.isTradingSunday ? '#d9ead3' : '#ffcccc';
        setCell(slot.col, '', emptyBg);
        setCell(slot.col + 1, '', emptyBg);
        setCell(slot.col + 2, formula, hrsBg);
        setCell(slot.col + 3, '', '#990000');
        continue;
      }

      const emp = slot.employee!;
      const shift = shiftMap.get(`${emp.id}__${day.date}`);
      const inCity = isShiftInCity(shift, city);
      const inOtherCity = Boolean(shift && !inCity);

      const marks = markMap.get(`${emp.id}__${day.date}`) ?? [];
      const hasDayOff = marks.some(
        (m) => m.kind === 'day_off' && (m.city === 'all' || m.city === city)
      );
      const hasOtherCityMark =
        inOtherCity ||
        marks.some((m) => m.kind === 'other_city' && (m.city === 'all' || m.city === city));

      if (inCity) {
        const isCrossForSlot = slot.homeSection
          ? shift.location !== slot.homeSection
          : shift.isCrossLocation;
        const timeBg = isCrossForSlot ? '#ff00ff' : '#ffcccc';
        setCell(slot.col, shift.start, timeBg);
        setCell(slot.col + 1, shift.end, timeBg);
        setCell(slot.col + 2, formula, hrsBg);
      } else {
        let emptyBg = '#ffcccc';
        if (!day.isOpen) emptyBg = '#ffffcc';
        else if (hasOtherCityMark) emptyBg = '#00ffff';
        else if (hasDayOff) emptyBg = '#ffffff';
        else if (day.isTradingSunday) emptyBg = '#d9ead3';

        setCell(slot.col, '', emptyBg);
        setCell(slot.col + 1, '', emptyBg);
        setCell(slot.col + 2, formula, hrsBg);
      }

      // Dark red separator column between employees
      setCell(slot.col + 3, '', '#990000');
    }

    tsvLines.push(tsvCells.join('\t'));
    htmlRows.push(`<tr>${htmlCells.join('')}</tr>`);
  });

  const lastSheetRow =
    (days.length > 0 && layout?.dateToRow[days[days.length - 1].date]) ||
    firstSheetRow + Math.max(0, days.length - 1);

  return {
    tsv: tsvLines.join('\n'),
    html: `<meta charset="utf-8"><table><tbody>${htmlRows.join('')}</tbody></table>`,
    targetStartCell: `A${firstSheetRow}`,
    targetEndCell: `${colIndexToLetters(maxCol)}${lastSheetRow}`,
    rowCount: days.length,
    colCount: maxCol,
  };
}

/**
 * Writes both text/html (with exact colors & live formulas) and text/plain TSV to the clipboard
 * so pasting directly into Google Sheets preserves colors, column alignment, and formulas.
 */
export async function copyScheduleToGoogleSheets(
  payload: ClipboardSchedulePayload
): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        'text/html': new Blob([payload.html], { type: 'text/html' }),
        'text/plain': new Blob([payload.tsv], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return;
    } catch {
      // Fall back to plain TSV if rich clipboard write is blocked
    }
  }
  await navigator.clipboard.writeText(payload.tsv);
}

/**
 * Builds a single-section TSV (legacy helper kept for backwards compatibility/tests).
 */
export function buildScheduleTsv(params: {
  city: CityId;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks?: AvailabilityMark[];
  layout?: SheetLayoutMeta | null;
}): string {
  return buildGoogleSheetsClipboardPayload({
    city: params.city,
    days: params.days,
    employees: params.employees,
    shifts: params.shifts,
    availabilityMarks: params.availabilityMarks ?? [],
    layout: params.layout,
  }).tsv;
}

/**
 * Generates a color-coded .xlsx workbook matching the exact Google Sheets layout
 * (including intermediate Dzień columns, blank employee blocks, colors, and live formulas).
 */
export function buildScheduleXlsx(params: {
  city: CityId;
  yearMonth: string;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
  layout?: SheetLayoutMeta | null;
}): Uint8Array {
  const { city, days, employees, shifts, availabilityMarks, layout } = params;
  const { slots, sectionHeaders } = buildColumnPlan(city, employees, layout);

  const empShiftMap = new Map<string, ShiftEntry>();
  for (const s of shifts) {
    empShiftMap.set(`${s.employeeId}__${s.date}`, s);
  }
  const markMap = new Map<string, AvailabilityMark[]>();
  for (const m of availabilityMarks) {
    const key = `${m.employeeId}__${m.date}`;
    const arr = markMap.get(key) ?? [];
    arr.push(m);
    markMap.set(key, arr);
  }

  const rowsXml: string[] = [];

  // Row 1: Section headers (ARKADIA, MOKOTÓW / Port Łódź, Manufaktura)
  const r1Cells: string[] = [];
  for (const sh of sectionHeaders) {
    const ref = `${colIndexToLetters(sh.col)}1`;
    r1Cells.push(
      `<c r="${ref}" t="inlineStr" s="1"><is><t>${xmlEscape(sh.title)}</t></is></c>`
    );
  }
  rowsXml.push(`<row r="1">${r1Cells.join('')}</row>`);

  // Row 2: Dzień & Employee names
  const r2Cells: string[] = [];
  for (const p of slots) {
    if (p.kind === 'date') {
      const ref = `${colIndexToLetters(p.col)}2`;
      r2Cells.push(`<c r="${ref}" t="inlineStr" s="1"><is><t>Dzień</t></is></c>`);
    } else if (p.kind === 'emp' && p.employee) {
      const ref = `${colIndexToLetters(p.col)}2`;
      r2Cells.push(
        `<c r="${ref}" t="inlineStr" s="2"><is><t>${xmlEscape(p.employee.name)}</t></is></c>`
      );
      r2Cells.push(`<c r="${colIndexToLetters(p.col + 3)}2" s="12"/>`);
    } else if (p.kind === 'blank_block') {
      r2Cells.push(`<c r="${colIndexToLetters(p.col + 3)}2" s="12"/>`);
    }
  }
  rowsXml.push(`<row r="2">${r2Cells.join('')}</row>`);

  // Rows 3..N: Each day of the month
  days.forEach((day, idx) => {
    const r = idx + 3;
    const serial = isoDateToExcelSerial(day.date);
    const cells: string[] = [];
    const hrsStyle = day.isTradingSunday ? 10 : !day.isOpen ? 11 : 5;
    const dateStyle = day.isTradingSunday ? 9 : !day.isOpen ? 11 : 3;

    for (const p of slots) {
      if (p.kind === 'date') {
        const ref = `${colIndexToLetters(p.col)}${r}`;
        cells.push(`<c r="${ref}" s="${dateStyle}"><v>${serial}</v></c>`);
        continue;
      }

      const cStart = colIndexToLetters(p.col);
      const cEnd = colIndexToLetters(p.col + 1);
      const cHrs = colIndexToLetters(p.col + 2);
      const cSep = colIndexToLetters(p.col + 3);

      if (p.kind === 'blank_block') {
        const emptyStyle = !day.isOpen ? 11 : day.isTradingSunday ? 9 : 4;
        cells.push(`<c r="${cStart}${r}" s="${emptyStyle}"/>`);
        cells.push(`<c r="${cEnd}${r}" s="${emptyStyle}"/>`);
        cells.push(
          `<c r="${cHrs}${r}" s="${hrsStyle}"><f>${cEnd}${r}-${cStart}${r}</f><v>0</v></c>`
        );
        cells.push(`<c r="${cSep}${r}" s="12"/>`);
        continue;
      }

      const emp = p.employee!;
      const shift = empShiftMap.get(`${emp.id}__${day.date}`);
      const shiftInThisCity = isShiftInCity(shift, city);
      const shiftInOtherCity = Boolean(shift && !shiftInThisCity);

      const marks = markMap.get(`${emp.id}__${day.date}`) ?? [];
      const hasDayOff = marks.some(
        (m) => m.kind === 'day_off' && (m.city === 'all' || m.city === city)
      );
      const hasOtherCityMark =
        shiftInOtherCity ||
        marks.some((m) => m.kind === 'other_city' && (m.city === 'all' || m.city === city));

      if (shiftInThisCity) {
        const isCrossForSlot = p.homeSection
          ? shift.location !== p.homeSection
          : shift.isCrossLocation;
        const timeStyle = isCrossForSlot ? 6 : 4;
        const sFrac = hhmmToExcelFraction(shift.start);
        const eFrac = hhmmToExcelFraction(shift.end);
        const hFrac = Math.max(0, eFrac - sFrac);
        cells.push(`<c r="${cStart}${r}" s="${timeStyle}"><v>${sFrac}</v></c>`);
        cells.push(`<c r="${cEnd}${r}" s="${timeStyle}"><v>${eFrac}</v></c>`);
        cells.push(
          `<c r="${cHrs}${r}" s="${hrsStyle}"><f>${cEnd}${r}-${cStart}${r}</f><v>${hFrac}</v></c>`
        );
      } else {
        let emptyStyle = 4; // normal pink
        if (!day.isOpen) emptyStyle = 11; // yellow closed
        else if (hasOtherCityMark) emptyStyle = 7; // cyan other city
        else if (hasDayOff) emptyStyle = 8; // white day off
        else if (day.isTradingSunday) emptyStyle = 9; // green trading sunday

        cells.push(`<c r="${cStart}${r}" s="${emptyStyle}"/>`);
        cells.push(`<c r="${cEnd}${r}" s="${emptyStyle}"/>`);
        cells.push(
          `<c r="${cHrs}${r}" s="${hrsStyle}"><f>${cEnd}${r}-${cStart}${r}</f><v>0</v></c>`
        );
      }

      cells.push(`<c r="${cSep}${r}" s="12"/>`);
    }

    rowsXml.push(`<row r="${r}">${cells.join('')}</row>`);
  });

  // Totals row
  const totRow = days.length + 3;
  const totCells: string[] = [];
  for (const p of slots) {
    if (p.kind === 'emp' && p.employee) {
      const cHrs = colIndexToLetters(p.col + 2);
      const totalHrs = shifts
        .filter((s) => s.employeeId === p.employee!.id && isShiftInCity(s, city))
        .reduce((acc, s) => acc + s.hours, 0);
      totCells.push(
        `<c r="${cHrs}${totRow}" s="13"><f>SUM(${cHrs}3:${cHrs}${totRow - 1})</f><v>${totalHrs / 24}</v></c>`
      );
    }
  }
  rowsXml.push(`<row r="${totRow}">${totCells.join('')}</row>`);

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>${rowsXml.join('')}</sheetData>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="dd.mm.yyyy"/>
    <numFmt numFmtId="165" formatCode="hh:mm"/>
    <numFmt numFmtId="166" formatCode="[h]:mm"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="10"/><name val="Arial"/></font>
    <font><b/><sz val="10"/><name val="Arial"/></font>
  </fonts>
  <fills count="11">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFF99"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFCC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFCCCC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFF9999"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFF00FF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF00FFFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF990000"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="14">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="2" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="165" fontId="0" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="165" fontId="0" fillId="5" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="165" fontId="0" fillId="6" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="8" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="9" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="165" fontId="0" fillId="9" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="10" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="166" fontId="1" fillId="5" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const wbXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Wszyscy grafik" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const enc = (s: string) => new TextEncoder().encode(s);
  return zipSync({
    '[Content_Types].xml': enc(contentTypesXml),
    '_rels/.rels': enc(relsXml),
    'xl/workbook.xml': enc(wbXml),
    'xl/_rels/workbook.xml.rels': enc(wbRelsXml),
    'xl/styles.xml': enc(stylesXml),
    'xl/worksheets/sheet1.xml': enc(sheetXml),
  });
}

// Keep unused type reference clean
export type _LocationIdRef = LocationId;
