import { zipSync } from 'fflate';
import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  ShiftEntry,
} from '../types/schedule';
import { parseTimeToMinutes } from './rules';

function xmlEscape(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colIndexToLetters(col: number): string {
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

function hhmmToExcelFraction(hhmm: string): number {
  return parseTimeToMinutes(hhmm) / (24 * 60);
}

/**
 * Generates a color-coded .xlsx workbook matching the team's Google Sheets layout
 * (pink shifts, magenta cross-location, cyan other-city, white day-off, green trading Sunday,
 * yellow closed Sunday/holiday, plus Excel formulas for daily & monthly hours).
 */
export function buildScheduleXlsx(params: {
  city: CityId;
  yearMonth: string;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
  availabilityMarks: AvailabilityMark[];
}): Uint8Array {
  const { city, days, employees, shifts, availabilityMarks } = params;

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

  // Group employees matching Warsaw (Arkadia + Mokotów) or Port Łódź layout
  const sections: Array<{ title: string; list: Employee[] }> =
    city === 'warsaw'
      ? [
          {
            title: 'ARKADIA',
            list: employees.filter(
              (e) =>
                e.homeLocation === 'arkadia' ||
                (e.sheetColumns?.warsaw?.section === 'arkadia')
            ),
          },
          {
            title: 'MOKOTÓW',
            list: employees.filter(
              (e) =>
                e.homeLocation === 'mokotow' &&
                e.sheetColumns?.warsaw?.section !== 'arkadia'
            ),
          },
        ]
      : [
          {
            title: 'Port Łódź',
            list: employees.filter(
              (e) => e.allowedLocations.includes('lodz') || e.homeLocation === 'lodz'
            ),
          },
        ];

  // Build column map: each section starts with a Dzień column, then 4 cols per employee (Start, End, Hours, Spacer)
  interface ColPlan {
    type: 'date' | 'emp';
    sectionTitle?: string;
    employee?: Employee;
    col: number; // 1-indexed
  }

  const colPlans: ColPlan[] = [];
  let curCol = 1;
  for (const sec of sections) {
    colPlans.push({ type: 'date', sectionTitle: sec.title, col: curCol });
    curCol += 1;
    for (const emp of sec.list) {
      colPlans.push({ type: 'emp', employee: emp, col: curCol });
      curCol += 4; // Start, End, Hours, Spacer
    }
  }
  colPlans.push({ type: 'date', col: curCol });

  // Style indices in styles.xml:
  // 0: default (white/no fill)
  // 1: header yellow (FFFF99) bold
  // 2: name header light yellow (FFFFCC) bold
  // 3: date col yellow (FFFF99) dd.mm.yyyy
  // 4: pink shift time (FFCCCC) hh:mm
  // 5: dark pink hours (FF9999) hh:mm
  // 6: magenta cross-location time (FF00FF) hh:mm
  // 7: cyan other-city (00FFFF)
  // 8: white day-off (FFFFFF)
  // 9: green trading sunday empty (D9EAD3)
  // 10: green trading sunday hours (D9EAD3) hh:mm
  // 11: yellow closed day (FFFFCC)
  // 12: spacer dark red (990000)
  // 13: totals row bold [h]:mm dark pink (FF9999)
  // 14: generated shift soft blue-pink (E0E7FF) hh:mm -> actually let's use pink FFCCCC or magenta FF00FF so it matches Google Sheets directly!

  const rowsXml: string[] = [];

  // Row 1: Section headers
  const r1Cells: string[] = [];
  for (const p of colPlans) {
    if (p.type === 'date' && p.sectionTitle) {
      const ref = `${colIndexToLetters(p.col + 1)}1`;
      r1Cells.push(`<c r="${ref}" t="inlineStr" s="1"><is><t>${xmlEscape(p.sectionTitle)}</t></is></c>`);
    }
  }
  rowsXml.push(`<row r="1">${r1Cells.join('')}</row>`);

  // Row 2: Dzień & Employee names
  const r2Cells: string[] = [];
  for (const p of colPlans) {
    if (p.type === 'date') {
      const ref = `${colIndexToLetters(p.col)}2`;
      r2Cells.push(`<c r="${ref}" t="inlineStr" s="1"><is><t>Dzień</t></is></c>`);
    } else if (p.employee) {
      const ref = `${colIndexToLetters(p.col)}2`;
      r2Cells.push(`<c r="${ref}" t="inlineStr" s="2"><is><t>${xmlEscape(p.employee.name)}</t></is></c>`);
      r2Cells.push(`<c r="${colIndexToLetters(p.col + 3)}2" s="12"/>`);
    }
  }
  rowsXml.push(`<row r="2">${r2Cells.join('')}</row>`);

  // Rows 3..N: Each day of the month
  days.forEach((day, idx) => {
    const r = idx + 3;
    const serial = isoDateToExcelSerial(day.date);
    const cells: string[] = [];

    for (const p of colPlans) {
      if (p.type === 'date') {
        const ref = `${colIndexToLetters(p.col)}${r}`;
        cells.push(`<c r="${ref}" s="3"><v>${serial}</v></c>`);
        continue;
      }

      const emp = p.employee!;
      const cStart = colIndexToLetters(p.col);
      const cEnd = colIndexToLetters(p.col + 1);
      const cHrs = colIndexToLetters(p.col + 2);
      const cSep = colIndexToLetters(p.col + 3);

      const shift = empShiftMap.get(`${emp.id}__${day.date}`);
      const shiftInThisCity =
        shift &&
        ((city === 'warsaw' && (shift.location === 'arkadia' || shift.location === 'mokotow')) ||
          (city === 'lodz' && shift.location === 'lodz'));
      const shiftInOtherCity = shift && !shiftInThisCity;

      const marks = markMap.get(`${emp.id}__${day.date}`) ?? [];
      const hasDayOff = marks.some(
        (m) => m.kind === 'day_off' && (m.city === 'all' || m.city === city)
      );
      const hasOtherCityMark =
        shiftInOtherCity ||
        marks.some((m) => m.kind === 'other_city' && (m.city === 'all' || m.city === city));

      const hrsStyle = day.isTradingSunday ? 10 : !day.isOpen ? 11 : 5;

      if (shiftInThisCity) {
        const timeStyle = shift.isCrossLocation ? 6 : 4;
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
  for (const p of colPlans) {
    if (p.type === 'emp' && p.employee) {
      const cHrs = colIndexToLetters(p.col + 2);
      const totalHrs = shifts
        .filter(
          (s) =>
            s.employeeId === p.employee!.id &&
            ((city === 'warsaw' && (s.location === 'arkadia' || s.location === 'mokotow')) ||
              (city === 'lodz' && s.location === 'lodz'))
        )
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
    <xf numFmtId="0" fontId="0" fillId="9" borderId="0" xfId="0" applyFill="1"/>
    <xf numFmtId="165" fontId="0" fillId="9" borderId="0" xfId="0" applyNumberFormat="1" applyFill="1"/>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>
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

/**
 * Generates tab-separated values (TSV) for quick paste into Google Sheets.
 */
export function buildScheduleTsv(params: {
  city: CityId;
  days: DayInfo[];
  employees: Employee[];
  shifts: ShiftEntry[];
}): string {
  const { city, days, employees, shifts } = params;
  const shiftMap = new Map<string, ShiftEntry>();
  for (const s of shifts) {
    shiftMap.set(`${s.employeeId}__${s.date}`, s);
  }

  const list =
    city === 'warsaw'
      ? employees.filter((e) => e.homeLocation === 'arkadia' || e.homeLocation === 'mokotow')
      : employees.filter((e) => e.allowedLocations.includes('lodz'));

  const header = ['Dzień', ...list.flatMap((e) => [e.name, 'Koniec', 'Godz', ''])];
  const lines = [header.join('\t')];

  for (const day of days) {
    const [y, m, d] = day.date.split('-');
    const row = [`${d}.${m}.${y}`];
    for (const emp of list) {
      const s = shiftMap.get(`${emp.id}__${day.date}`);
      const inCity =
        s &&
        ((city === 'warsaw' && (s.location === 'arkadia' || s.location === 'mokotow')) ||
          (city === 'lodz' && s.location === 'lodz'));
      if (inCity) {
        const hrs = Math.floor(s.hours);
        const mins = Math.round((s.hours - hrs) * 60);
        row.push(s.start, s.end, `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`, '');
      } else {
        row.push('', '', '00:00', '');
      }
    }
    lines.push(row.join('\t'));
  }

  return lines.join('\n');
}
