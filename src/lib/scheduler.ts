import type {
  AvailabilityMark,
  CityId,
  DayInfo,
  Employee,
  EmployeeHourSummary,
  LocationId,
  ShiftEntry,
  ShiftType,
  SolverReport,
  UnfilledSlot,
} from '../types/schedule';
import {
  ALL_LOCATIONS,
  getDayDemand,
  isSheetCrossLocation,
  LOCATION_META,
  SHIFT_TEMPLATES,
} from './rules';

export interface SolverInput {
  yearMonth: string; // YYYY-MM
  days: DayInfo[];
  employees: Employee[];
  existingShifts: ShiftEntry[]; // all shifts for this month (locked ones will be preserved, unlocked generated ones replaced)
  availabilityMarks: AvailabilityMark[];
  activeLocations?: LocationId[]; // defaults to ALL_LOCATIONS
  seed?: number; // optional seed for alternative variations
}

export interface SolverOutput {
  shifts: ShiftEntry[];
  report: SolverReport;
}

interface SlotNeed {
  id: string;
  date: string;
  weekday: number;
  location: LocationId;
  shiftType: Exclude<ShiftType, 'custom'>;
  hours: number;
  assignedEmployeeId: string | null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Checks whether an employee is legally/logistically allowed to work at `location` on `date` (`weekday`).
 */
export function isEmployeeAvailableForSlot(
  emp: Employee,
  date: string,
  weekday: number,
  location: LocationId,
  marksByEmpDate: Map<string, AvailabilityMark[]>
): boolean {
  if (!emp.active) return false;
  if (!emp.allowedLocations.includes(location)) return false;
  if (emp.allowedWeekdays && !emp.allowedWeekdays.includes(weekday)) return false;

  const marks = marksByEmpDate.get(`${emp.id}__${date}`);
  if (marks && marks.length > 0) {
    const targetCity: CityId = LOCATION_META[location].city;
    for (const m of marks) {
      if (m.city === 'all' || m.city === targetCity) {
        return false;
      }
    }
  }
  return true;
}

function getConsecutiveStreakIfAssigned(
  empId: string,
  date: string,
  dayIndexMap: Map<string, number>,
  datesByIndex: string[],
  assignedByEmpDate: Map<string, boolean>
): number {
  const idx = dayIndexMap.get(date);
  if (idx === undefined) return 1;
  let streak = 1;
  for (let i = idx - 1; i >= 0; i--) {
    if (assignedByEmpDate.get(`${empId}__${datesByIndex[i]}`)) streak++;
    else break;
  }
  for (let i = idx + 1; i < datesByIndex.length; i++) {
    if (assignedByEmpDate.get(`${empId}__${datesByIndex[i]}`)) streak++;
    else break;
  }
  return streak;
}

/**
 * Generates an optimal schedule for the given month while strictly preserving all locked shifts
 * and respecting days off, location eligibility, weekday limits, and hour constraints.
 */
export function generateMonthSchedule(input: SolverInput): SolverOutput {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const rng = mulberry32(input.seed ?? 1337);

  const monthPrefix = `${input.yearMonth}-`;
  const empById = new Map<string, Employee>();
  for (const e of input.employees) {
    empById.set(e.id, e);
  }

  // Keep locked shifts strictly untouched
  const lockedShifts = input.existingShifts.filter(
    (s) => s.locked && s.date.startsWith(monthPrefix)
  );

  // Build availability index
  const marksByEmpDate = new Map<string, AvailabilityMark[]>();
  for (const m of input.availabilityMarks) {
    if (!m.date.startsWith(monthPrefix)) continue;
    const key = `${m.employeeId}__${m.date}`;
    const arr = marksByEmpDate.get(key) ?? [];
    arr.push(m);
    marksByEmpDate.set(key, arr);
  }

  // Track locked occupancy per (employee, date) and hours per employee
  const lockedByEmpDate = new Map<string, ShiftEntry>();
  const lockedHours = new Map<string, number>();
  for (const e of input.employees) lockedHours.set(e.id, 0);

  for (const s of lockedShifts) {
    lockedByEmpDate.set(`${s.employeeId}__${s.date}`, s);
    lockedHours.set(s.employeeId, (lockedHours.get(s.employeeId) ?? 0) + s.hours);
  }

  // Build list of remaining open slots for all open days across active locations
  const locations: LocationId[] =
    input.activeLocations && input.activeLocations.length > 0
      ? input.activeLocations
      : ALL_LOCATIONS;
  const shiftTypes: Array<Exclude<ShiftType, 'custom'>> = ['first', 'second', 'middle'];

  const slots: SlotNeed[] = [];
  let totalRequiredSlots = 0;
  let lockedSlotsCovered = 0;

  for (const day of input.days) {
    if (!day.isOpen) continue;

    for (const loc of locations) {
      const demand = getDayDemand(loc, day.weekday);
      const dayLocLocked = lockedShifts.filter(
        (s) => s.date === day.date && s.location === loc
      );

      // Count locked shifts by classified type; treat 'custom' as matching whichever still needs headcount
      const lockedCounts: Record<Exclude<ShiftType, 'custom'>, number> = {
        first: 0,
        second: 0,
        middle: 0,
      };
      let customCount = 0;
      for (const ls of dayLocLocked) {
        if (ls.shiftType === 'custom') customCount++;
        else lockedCounts[ls.shiftType]++;
      }

      // Apply locked shifts to demand
      const remaining: Record<Exclude<ShiftType, 'custom'>, number> = {
        first: Math.max(0, demand.first - lockedCounts.first),
        second: Math.max(0, demand.second - lockedCounts.second),
        middle: Math.max(0, demand.middle - lockedCounts.middle),
      };

      // Note: if someone has a locked 'middle' shift on a Wed-Sat (where demand.middle=0),
      // let it help cover an open slot only if total locked >= total demand
      const totalDayDemand = demand.first + demand.second + demand.middle;
      totalRequiredSlots += totalDayDemand;

      let extraLocked =
        Math.max(0, lockedCounts.first - demand.first) +
        Math.max(0, lockedCounts.second - demand.second) +
        Math.max(0, lockedCounts.middle - demand.middle) +
        customCount;

      // Let extra locked shifts on the same day/location absorb remaining slots if any
      // (e.g., Dec 2 Arkadia has a locked 12:00-21:00 middle shift on a Wednesday)
      while (extraLocked > 0) {
        const absorbType = shiftTypes.find((st) => remaining[st] > 0);
        if (!absorbType) break;
        remaining[absorbType]--;
        extraLocked--;
      }

      const remTotal = remaining.first + remaining.second + remaining.middle;
      lockedSlotsCovered += totalDayDemand - remTotal;

      for (const st of shiftTypes) {
        for (let k = 0; k < remaining[st]; k++) {
          const tpl = SHIFT_TEMPLATES[loc][st];
          slots.push({
            id: `${day.date}__${loc}__${st}__${k}`,
            date: day.date,
            weekday: day.weekday,
            location: loc,
            shiftType: st,
            hours: tpl.hours,
            assignedEmployeeId: null,
          });
        }
      }
    }
  }

  // Helper structures for assignment state
  const currentHours = new Map<string, number>();
  for (const e of input.employees) {
    currentHours.set(e.id, lockedHours.get(e.id) ?? 0);
  }
  const assignedByEmpDate = new Map<string, boolean>();
  for (const s of lockedShifts) {
    assignedByEmpDate.set(`${s.employeeId}__${s.date}`, true);
  }

  const dayIndexMap = new Map<string, number>();
  const datesByIndex = input.days.map((d, i) => {
    dayIndexMap.set(d.date, i);
    return d.date;
  });

  // Compute target average hours per pool for balanced distribution
  // Regular staff = active non-managers without high-min special targets (e.g. <= 160h min)
  const isRegularStaff = (e: Employee) =>
    e.active && !e.isManager && (!e.minHours || e.minHours <= 160) && !e.allowedWeekdays;

  const warsawPool = input.employees.filter(
    (e) =>
      isRegularStaff(e) &&
      (e.allowedLocations.includes('arkadia') || e.allowedLocations.includes('mokotow')) &&
      !e.allowedLocations.includes('lodz') &&
      !e.allowedLocations.includes('manufaktura')
  );
  const lodzPool = input.employees.filter(
    (e) =>
      isRegularStaff(e) &&
      (e.allowedLocations.includes('lodz') || e.allowedLocations.includes('manufaktura'))
  );

  // Estimate target hours for regular employees in each pool
  const estimatePoolTarget = (pool: Employee[], locs: LocationId[]): number => {
    if (pool.length === 0) return 155;
    const totalNeededHrs =
      lockedShifts
        .filter((s) => locs.includes(s.location))
        .reduce((acc, s) => acc + s.hours, 0) +
      slots.filter((s) => locs.includes(s.location)).reduce((acc, s) => acc + s.hours, 0);
    let reserved = 0;
    for (const e of input.employees) {
      if (!e.active) continue;
      const inLoc = e.allowedLocations.some((l) => locs.includes(l));
      if (!inLoc) continue;
      if (e.isManager && e.maxHours) {
        const isLodzSide = locs.includes('lodz') || locs.includes('manufaktura');
        const share = isLodzSide ? 35 : 45;
        reserved += Math.min(e.maxHours, share);
      } else if (e.minHours && e.minHours > 160) {
        reserved += e.minHours + 3;
      } else if (e.allowedWeekdays) {
        reserved += 95;
      }
    }
    const rem = Math.max(0, totalNeededHrs - reserved);
    return Math.min(192, Math.max(148, rem / pool.length));
  };

  const warsawTarget = estimatePoolTarget(warsawPool, ['arkadia', 'mokotow']);
  const lodzTarget = estimatePoolTarget(lodzPool, ['lodz', 'manufaktura']);

  const getEmployeeTarget = (emp: Employee): number => {
    if (emp.isManager && emp.minHours && emp.maxHours) {
      return (emp.minHours + emp.maxHours) / 2;
    }
    if (emp.minHours && emp.minHours > 160) {
      return Math.min(emp.maxHours ?? 200, emp.minHours + 4);
    }
    if (emp.allowedWeekdays) {
      return 110;
    }
    const isLodzHome = emp.homeLocation === 'lodz' || emp.homeLocation === 'manufaktura';
    const poolT = isLodzHome ? lodzTarget : warsawTarget;
    return Math.min(emp.maxHours ?? 200, Math.max(emp.minHours ?? 145, poolT));
  };

  const canAssign = (emp: Employee, slot: SlotNeed): boolean => {
    if (assignedByEmpDate.get(`${emp.id}__${slot.date}`)) return false;
    if (!isEmployeeAvailableForSlot(emp, slot.date, slot.weekday, slot.location, marksByEmpDate)) {
      return false;
    }
    const cur = currentHours.get(emp.id) ?? 0;
    if (emp.maxHours !== undefined && cur + slot.hours > emp.maxHours + 0.001) {
      return false;
    }
    return true;
  };

  const assignSlot = (slot: SlotNeed, empId: string) => {
    slot.assignedEmployeeId = empId;
    assignedByEmpDate.set(`${empId}__${slot.date}`, true);
    currentHours.set(empId, (currentHours.get(empId) ?? 0) + slot.hours);
  };

  const unassignSlot = (slot: SlotNeed) => {
    const empId = slot.assignedEmployeeId;
    if (!empId) return;
    slot.assignedEmployeeId = null;
    assignedByEmpDate.delete(`${empId}__${slot.date}`);
    currentHours.set(empId, Math.max(0, (currentHours.get(empId) ?? 0) - slot.hours));
  };

  // Precompute static candidate counts for MRV ordering
  const staticEligibleCount = (slot: SlotNeed): number =>
    input.employees.filter((e) =>
      isEmployeeAvailableForSlot(e, slot.date, slot.weekday, slot.location, marksByEmpDate)
    ).length;

  // Score an employee for a slot (lower is better)
  const scoreCandidate = (emp: Employee, slot: SlotNeed, remainingDaysForEmp: number): number => {
    const cur = currentHours.get(emp.id) ?? 0;
    const after = cur + slot.hours;
    let score = 0;

    // 1. Strongly prioritize employees who still need minimum hours
    //    (Iwona/Anastasia >= 185h get extra urgency because 185h requires ~23+ shifts)
    if (emp.minHours !== undefined && cur < emp.minHours) {
      const deficit = emp.minHours - cur;
      const urgency = deficit / Math.max(1, remainingDaysForEmp * 8);
      const highTargetBoost = emp.minHours >= 180 ? 350 : 0;
      score -= 800 + highTargetBoost + urgency * 650 + deficit * 3;
      // Prefer longer shifts (9h middle / 8h first) when employee has big deficit
      score -= slot.hours * (emp.minHours >= 180 ? 22 : 12);
    } else if (emp.minHours !== undefined && cur >= emp.minHours) {
      // Already met min hours — mild penalty so others still below minHours get priority
      score += 140 + (after - emp.minHours) * 5;
    }

    // 2. For capped managers (Valeriia: 70-90h) once above minHours, keep near 80h sweet spot
    if (emp.isManager && emp.maxHours !== undefined && emp.minHours !== undefined && cur >= emp.minHours) {
      const mid = (emp.minHours + emp.maxHours) / 2;
      if (after > mid) {
        score += 180 + (after - mid) * 25;
      } else {
        score += 40;
      }
    }

    // 3. Soft brake when approaching hard maxHours (200h)
    if (emp.maxHours !== undefined && after > emp.maxHours - 10) {
      score += 100 + (after - (emp.maxHours - 10)) * 20;
    }

    // 4. Fair balance around target hours
    const target = getEmployeeTarget(emp);
    const ratio = after / Math.max(40, target);
    score += ratio * 220;

    // 5. Prefer home location & home city (keeps Sofiia mostly at Manufaktura, gives Iwona priority at Arkadia, lets Valeriia flex across all 4)
    if (emp.homeLocation !== slot.location) {
      if (emp.isManager) {
        score += 12;
      } else {
        const sameCity =
          LOCATION_META[emp.homeLocation].city === LOCATION_META[slot.location].city;
        score += sameCity ? 60 : 140;
      }
    } else if (emp.allowedLocations.length === 1) {
      // Single-location employee (e.g. Iwona Kawka -> Arkadia only) gets priority at their sole location
      score -= 45;
    }

    // 6. Mild preference against very long consecutive streaks (>5 days in a row)
    const streak = getConsecutiveStreakIfAssigned(
      emp.id,
      slot.date,
      dayIndexMap,
      datesByIndex,
      assignedByEmpDate
    );
    if (streak > 5) {
      score += (streak - 5) * 45;
    }

    // 7. Tiny deterministic tie-breaker jitter
    score += rng() * 3;
    return score;
  };

  // Phase 1: Greedy MRV construction
  // Sort slots: most constrained slots first, then middle/first (longer shifts) first
  const orderedSlots = [...slots].sort((a, b) => {
    const ca = staticEligibleCount(a);
    const cb = staticEligibleCount(b);
    if (ca !== cb) return ca - cb;
    if (b.hours !== a.hours) return b.hours - a.hours;
    return a.date.localeCompare(b.date);
  });

  // Precompute how many open days remain from each date for urgency calculation
  const openDaysRemaining = new Map<string, number>();
  let remOpen = 0;
  for (let i = input.days.length - 1; i >= 0; i--) {
    if (input.days[i].isOpen) remOpen++;
    openDaysRemaining.set(input.days[i].date, remOpen);
  }

  for (const slot of orderedSlots) {
    const candidates = input.employees.filter((e) => canAssign(e, slot));
    if (candidates.length === 0) continue;

    let bestEmp = candidates[0];
    let bestScore = Infinity;
    const remDays = openDaysRemaining.get(slot.date) ?? 1;

    for (const emp of candidates) {
      const sc = scoreCandidate(emp, slot, remDays);
      if (sc < bestScore) {
        bestScore = sc;
        bestEmp = emp;
      }
    }
    assignSlot(slot, bestEmp.id);
  }

  // Phase 2A: Augmenting 1-hop repair for any unfilled slots
  // If slot U is unfilled, find an employee E who is available for U on U.date (ignoring same-day conflict),
  // currently assigned to slot S on U.date, and see if another free employee F can take slot S!
  for (let pass = 0; pass < 4; pass++) {
    let improved = false;
    for (const uSlot of slots) {
      if (uSlot.assignedEmployeeId) continue;

      // Direct check first (maybe earlier swap freed someone)
      const direct = input.employees.filter((e) => canAssign(e, uSlot));
      if (direct.length > 0) {
        direct.sort(
          (a, b) => (currentHours.get(a.id) ?? 0) - (currentHours.get(b.id) ?? 0)
        );
        assignSlot(uSlot, direct[0].id);
        improved = true;
        continue;
      }

      // 1-hop same-day swap
      const sameDayAssigned = slots.filter(
        (s) => s.date === uSlot.date && s.assignedEmployeeId !== null
      );
      for (const sSlot of sameDayAssigned) {
        const holder = empById.get(sSlot.assignedEmployeeId!)!;
        if (
          !isEmployeeAvailableForSlot(
            holder,
            uSlot.date,
            uSlot.weekday,
            uSlot.location,
            marksByEmpDate
          )
        ) {
          continue;
        }
        const holderNewHours =
          (currentHours.get(holder.id) ?? 0) - sSlot.hours + uSlot.hours;
        if (holder.maxHours !== undefined && holderNewHours > holder.maxHours + 0.001) {
          continue;
        }

        // Can anyone free take sSlot?
        unassignSlot(sSlot);
        const replacements = input.employees.filter(
          (e) => e.id !== holder.id && canAssign(e, sSlot)
        );
        if (replacements.length > 0) {
          replacements.sort(
            (a, b) => (currentHours.get(a.id) ?? 0) - (currentHours.get(b.id) ?? 0)
          );
          assignSlot(sSlot, replacements[0].id);
          assignSlot(uSlot, holder.id);
          improved = true;
          break;
        } else {
          // Roll back
          assignSlot(sSlot, holder.id);
        }
      }
    }
    if (!improved) break;
  }

  // Phase 2B: Min-hours repair & global objective optimization
  const computeGlobalCost = (): number => {
    let cost = 0;

    // Heavy penalty for unfilled slots
    for (const s of slots) {
      if (!s.assignedEmployeeId) {
        cost += 50000;
      } else {
        const emp = empById.get(s.assignedEmployeeId)!;
        if (emp.homeLocation !== s.location) {
          if (emp.isManager) {
            cost += 3;
          } else {
            const sameCity =
              LOCATION_META[emp.homeLocation].city === LOCATION_META[s.location].city;
            cost += sameCity ? 18 : 42;
          }
        }
      }
    }

    // Heavy penalty for violating minHours or maxHours
    for (const emp of input.employees) {
      if (!emp.active) continue;
      const hrs = currentHours.get(emp.id) ?? 0;
      if (emp.minHours !== undefined && hrs < emp.minHours - 0.001) {
        const deficit = emp.minHours - hrs;
        cost += 12000 + deficit * 800;
      }
      if (emp.maxHours !== undefined && hrs > emp.maxHours + 0.001) {
        const excess = hrs - emp.maxHours;
        cost += 20000 + excess * 1200;
      }
    }

    // Balance variance among regular employees within Warsaw & Łódź pools
    const addPoolVarianceCost = (pool: Employee[]) => {
      if (pool.length <= 1) return;
      const hrsList = pool.map((e) => currentHours.get(e.id) ?? 0);
      const mean = hrsList.reduce((a, b) => a + b, 0) / hrsList.length;
      for (const h of hrsList) {
        const diff = h - mean;
        cost += diff * diff * 0.45;
      }
    };
    addPoolVarianceCost(warsawPool);
    addPoolVarianceCost(lodzPool);

    return cost;
  };

  let bestCost = computeGlobalCost();

  // Hill climbing: single-slot reassignments + 2-slot swaps
  for (let iter = 0; iter < 12; iter++) {
    let improved = false;

    // Try reassigning any slot to another free eligible employee
    for (const slot of slots) {
      const oldEmpId = slot.assignedEmployeeId;
      if (!oldEmpId) continue;

      unassignSlot(slot);
      let bestEmpId = oldEmpId;
      assignSlot(slot, oldEmpId);

      for (const cand of input.employees) {
        if (cand.id === oldEmpId) continue;
        unassignSlot(slot);
        if (canAssign(cand, slot)) {
          assignSlot(slot, cand.id);
          const c = computeGlobalCost();
          if (c < bestCost - 0.05) {
            bestCost = c;
            bestEmpId = cand.id;
            improved = true;
          }
          unassignSlot(slot);
        }
        assignSlot(slot, bestEmpId);
      }
    }

    // Try swapping two employees between two slots (helps push Iwona/Anastasia onto longer shifts or reduce cross-location)
    const assignedSlots = slots.filter((s) => s.assignedEmployeeId !== null);
    for (let i = 0; i < assignedSlots.length; i++) {
      const sA = assignedSlots[i];
      const eA = empById.get(sA.assignedEmployeeId!)!;
      for (let j = i + 1; j < assignedSlots.length; j++) {
        const sB = assignedSlots[j];
        if (!sB.assignedEmployeeId || sB.assignedEmployeeId === eA.id) continue;
        // Skip pointless same-duration same-location swaps
        if (sA.location === sB.location && sA.hours === sB.hours && sA.date !== sB.date) {
          continue;
        }
        const eB = empById.get(sB.assignedEmployeeId)!;

        // Check quick availability before modifying
        if (
          !isEmployeeAvailableForSlot(eA, sB.date, sB.weekday, sB.location, marksByEmpDate) ||
          !isEmployeeAvailableForSlot(eB, sA.date, sA.weekday, sA.location, marksByEmpDate)
        ) {
          continue;
        }

        unassignSlot(sA);
        unassignSlot(sB);

        if (canAssign(eA, sB) && canAssign(eB, sA)) {
          assignSlot(sB, eA.id);
          assignSlot(sA, eB.id);
          const c = computeGlobalCost();
          if (c < bestCost - 0.05) {
            bestCost = c;
            improved = true;
            break;
          } else {
            unassignSlot(sB);
            unassignSlot(sA);
            assignSlot(sA, eA.id);
            assignSlot(sB, eB.id);
          }
        } else {
          assignSlot(sA, eA.id);
          assignSlot(sB, eB.id);
        }
      }
    }

    if (!improved) break;
  }

  // Materialize generated ShiftEntry records
  const generatedShifts: ShiftEntry[] = [];
  const unfilledSlots: UnfilledSlot[] = [];

  for (const slot of slots) {
    if (slot.assignedEmployeeId) {
      const emp = empById.get(slot.assignedEmployeeId)!;
      const tpl = SHIFT_TEMPLATES[slot.location][slot.shiftType];
      generatedShifts.push({
        employeeId: emp.id,
        date: slot.date,
        location: slot.location,
        shiftType: slot.shiftType,
        start: tpl.start,
        end: tpl.end,
        hours: tpl.hours,
        origin: 'generated',
        locked: false,
        isCrossLocation: isSheetCrossLocation(emp, slot.location),
      });
    } else {
      // Explain why slot could not be filled
      const eligible = input.employees.filter((e) =>
        isEmployeeAvailableForSlot(e, slot.date, slot.weekday, slot.location, marksByEmpDate)
      );
      const reason =
        eligible.length === 0
          ? 'No eligible employees available (days off / weekday restrictions)'
          : `All ${eligible.length} available employees are already assigned on ${slot.date} or at max hours`;
      unfilledSlots.push({
        date: slot.date,
        location: slot.location,
        shiftType: slot.shiftType,
        reason,
      });
    }
  }

  const allMonthShifts = [...lockedShifts, ...generatedShifts].sort((a, b) =>
    a.date === b.date
      ? a.location.localeCompare(b.location) || a.start.localeCompare(b.start)
      : a.date.localeCompare(b.date)
  );

  // Build employee hour summaries & warnings
  const employeeSummaries: Record<string, EmployeeHourSummary> = {};
  const warnings: string[] = [];

  for (const emp of input.employees) {
    const empLocked = lockedShifts
      .filter((s) => s.employeeId === emp.id)
      .reduce((acc, s) => acc + s.hours, 0);
    const empGen = generatedShifts
      .filter((s) => s.employeeId === emp.id)
      .reduce((acc, s) => acc + s.hours, 0);
    const total = Math.round((empLocked + empGen) * 100) / 100;
    const shiftCount = allMonthShifts.filter((s) => s.employeeId === emp.id).length;

    let status: EmployeeHourSummary['status'] = 'ok';
    if (emp.active && emp.minHours !== undefined && total < emp.minHours - 0.01) {
      status = 'under_min';
      warnings.push(
        `${emp.name}: ${total.toFixed(2)}h is below minimum target ${emp.minHours}h`
      );
    } else if (emp.active && emp.maxHours !== undefined && total > emp.maxHours + 0.01) {
      status = 'over_max';
      warnings.push(
        `${emp.name}: ${total.toFixed(2)}h exceeds maximum cap ${emp.maxHours}h`
      );
    }

    employeeSummaries[emp.id] = {
      employeeId: emp.id,
      lockedHours: Math.round(empLocked * 100) / 100,
      generatedHours: Math.round(empGen * 100) / 100,
      totalHours: total,
      shiftCount,
      minHours: emp.minHours,
      maxHours: emp.maxHours,
      status,
    };
  }

  if (unfilledSlots.length > 0) {
    warnings.unshift(`${unfilledSlots.length} required shift slot(s) could not be filled.`);
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    shifts: allMonthShifts,
    report: {
      totalRequiredSlots,
      lockedSlotsCovered,
      generatedSlotsFilled: generatedShifts.length,
      unfilledSlots,
      employeeSummaries,
      durationMs: Math.round(t1 - t0),
      warnings,
    },
  };
}
