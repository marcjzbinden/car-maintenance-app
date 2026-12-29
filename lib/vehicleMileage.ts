import { loadCollection } from "@/lib/loadCollection";
import { completedAtToLocalDateInput, getLocalDateInputValue } from "@/lib/maintenanceDates";
import { mileageHistory, mileageLabel, nearby, type Reading, type ReadingValues } from "@/lib/mileage";
import { supabase } from "@/lib/supabaseClient";

export type MileageScope = Pick<Reading, "garage_id" | "vehicle_id">;
export type Submission = MileageScope & ReadingValues & { id: string };

export function loadVehicleMaintenance(scope: MileageScope) {
  return loadCollection((from, to) => supabase.from("maintenance_items")
    .select("*", { count: "exact" }).match(scope)
    .order("created_at", { ascending: false }).order("id").range(from, to), row => row.id);
}

export async function checkReadingSession(userId: string) {
  // A missing or anonymous claim can make a restricted collection look empty.
  const { data, error } = await supabase.auth.getClaims();
  if (error || data?.claims.sub !== userId || data.claims.is_anonymous !== false) {
    throw new Error("Sign in again to access mileage.");
  }
}

export async function loadReadings(scope: MileageScope, userId: string) {
  await checkReadingSession(userId);
  return loadCollection((from, to) => supabase.from("vehicle_odometer_readings")
    .select("*", { count: "exact" }).match(scope)
    .order("observed_on", { ascending: false }).order("id").range(from, to), row => row.id);
}

export async function recoverReading(payload: Submission, userId: string) {
  const { id, vehicle_id, garage_id } = payload;
  const { data, error } = await supabase.from("vehicle_odometer_readings")
    .select("*").match({ id, vehicle_id, garage_id }).maybeSingle();
  if (error) throw error;
  if (!data) return "missing";
  return data.created_by === userId && data.mileage === payload.mileage
    && data.observed_on === payload.observed_on && data.notes === payload.notes
    ? "matched" : "different";
}

// Service readings remain wholly owned by the existing maintenance workflows.
export async function confirmServiceMileage(
  scope: MileageScope, userId: string, completedAt: string, miles: number,
  showError: (message: string) => void, editingId?: string,
) {
  try {
    const [manual, services] = await Promise.all([loadReadings(scope, userId), loadVehicleMaintenance(scope)]);
    const day = completedAtToLocalDateInput(completedAt);
    const history = mileageHistory(manual, services.filter(row => row.id !== editingId));
    const evidence = nearby(history.filter(group => group.day <= getLocalDateInputValue()), day, miles);
    if (!evidence.decrease) return true;
    const neighbors = evidence.groups.filter(group => group.day !== day)
      .map(group => mileageLabel(group.day, group.miles)).join("\n");
    return window.confirm("Mileage decreases between readings.\n\nService: " + mileageLabel(day, miles)
      + "\nNearby readings:\n" + neighbors + "\n\nSave this service mileage anyway?");
  } catch {
    showError("Could not check mileage history. Retry before saving this mileage.");
    return false;
  }
}
