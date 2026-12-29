import type { Tables } from "@/lib/database.types";
import { completedAtToLocalDateInput, formatDateOnly, getLocalDateInputValue } from "./maintenanceDates";

export const MAX_POSTGRES_INTEGER = 2_147_483_647;
export type Reading = Tables<"vehicle_odometer_readings">;
export type ReadingValues = Pick<Reading, "observed_on" | "mileage" | "notes">;
export type Service = Pick<Tables<"maintenance_items">, "id" | "title" | "completed_at" | "service_mileage">;
type Source = { kind: "manual"; row: Reading } | { kind: "service"; row: Service };
export type MileageGroup = {
  day: string;
  miles: number;
  sources: Source[];
  conflict: boolean;
  decrease: boolean;
};

export function parseMileage(value: string, label = "Service mileage") {
  const normalized = value.trim();
  if (!normalized) return { value: null, error: null };
  if (!/^\d+$/.test(normalized)) return { value: null, error: label + " must be a whole number." };
  const mileage = Number(normalized);
  if (!Number.isSafeInteger(mileage) || mileage > MAX_POSTGRES_INTEGER) {
    return { value: null, error: label + " is too large." };
  }
  return { value: mileage, error: null };
}

export function validateReading(day: string, miles: string, notes: string): ReadingValues | string {
  const parsed = parseMileage(miles, "Mileage");
  if (parsed.value === null) return parsed.error ?? "Enter the mileage, including zero if applicable.";
  const date = new Date(day + "T00:00:00Z");
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) || day.startsWith("0000")
    || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    return "Choose a valid observation date.";
  }
  if (day > getLocalDateInputValue()) return "The observation date cannot be in the future.";
  return { observed_on: day, mileage: parsed.value, notes: notes.trim() || null };
}

export function mileageHistory(readings: Reading[], services: Service[]) {
  const byDay = new Map<string, Map<number, MileageGroup>>();
  function add(day: string, miles: number, source: Source) {
    let values = byDay.get(day);
    if (!values) {
      values = new Map();
      byDay.set(day, values);
    }
    let group = values.get(miles);
    if (!group) {
      group = { day, miles, sources: [], conflict: false, decrease: false };
      values.set(miles, group);
    }
    group.sources.push(source);
  }
  for (const row of readings) add(row.observed_on, row.mileage, { kind: "manual", row });
  for (const row of services) {
    if (row.completed_at && row.service_mileage !== null) {
      add(completedAtToLocalDateInput(row.completed_at), row.service_mileage, { kind: "service", row });
    }
  }

  // Within a day mileage is a display key only. The order of observations is unknown.
  const result: MileageGroup[] = [];
  let previousMax = -1;
  for (const day of [...byDay.keys()].sort()) {
    const values = Array.from(byDay.get(day)!.values()).sort((a, b) => b.miles - a.miles);
    for (const group of values) {
      group.conflict = values.length > 1;
      group.decrease = group.miles < previousMax;
      result.push(group);
    }
    previousMax = values[0].miles;
  }
  return result.reverse();
}

export function latestGroups(history: MileageGroup[], today: string) {
  const latest = history.find(group => group.day <= today);
  return latest ? history.filter(group => group.day === latest.day) : [];
}

export function nearby(history: MileageGroup[], day: string, miles: number) {
  const earlier = history.find(group => group.day < day)?.day;
  const following = history.filter(group => group.day > day).at(-1)?.day;
  const groups = history.filter(group => group.day === earlier || group.day === day || group.day === following);
  const duplicate = groups.find(group => group.day === day && group.miles === miles);
  const conflict = groups.some(group => group.day === day && group.miles !== miles);
  const decrease = groups.some(group =>
    (group.day < day && group.miles > miles) || (group.day > day && group.miles < miles));
  return { groups, duplicate, conflict, decrease };
}

export function mileageLabel(day: string, miles: number) {
  return formatDateOnly(day) + " · " + miles.toLocaleString() + " mi";
}
