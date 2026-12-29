import type { Tables } from "@/lib/database.types";
import { dateOnlyToNoonUtc } from "@/lib/maintenanceDates";
import { supabase } from "@/lib/supabaseClient";
import { MAX_POSTGRES_INTEGER } from "@/lib/mileage";

export type MaintenanceInvoiceItem = Pick<
  Tables<"maintenance_items">,
  | "id" | "garage_id" | "vehicle_id" | "title" | "due_date" | "created_at"
  | "completed_at" | "service_mileage" | "service_provider" | "self_performed" | "service_cost"
>;

export type InvoiceSource = {
  filename: string;
  review: Tables<"vehicle_document_reviews">;
  linkedItems: MaintenanceInvoiceItem[];
};

export type ServiceDetails = {
  date?: string;
  mileage?: number;
  performer?: { provider: string | null; selfPerformed: boolean };
  cost?: number | null;
};

export type ServiceDraft = {
  date: string;
  mileage: string;
  provider: string;
  selfPerformed: boolean;
  cost: string;
};

export type InvoiceEvidence = Pick<Tables<"vehicle_document_reviews">, "document_id" | "reviewed_at"> & {
  requiresUnsharedInvoice?: boolean;
};

const MAX_SERVICE_COST = 9_999_999_999.99;
export const serviceCostFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const invoiceDateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

export function formatInvoiceDate(date: string) {
  const timestamp = dateOnlyToNoonUtc(date);
  return timestamp ? invoiceDateFormat.format(new Date(timestamp)) : date;
}

export function parseServiceCost(value: string) {
  const amount = value.trim();
  if (!amount) return { value: null, error: null };
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) {
    return {
      value: null,
      error: "Enter a nonnegative service cost in USD with up to two decimal places.",
    };
  }
  const cost = Number(amount);
  if (!Number.isFinite(cost) || cost > MAX_SERVICE_COST) {
    return { value: null, error: "Service cost cannot exceed $9,999,999,999.99." };
  }
  return { value: cost, error: null };
}

export function getInvoiceValues(review: InvoiceSource["review"]) {
  const { document_date, mileage, provider, total_cost } = review;
  return {
    date: document_date && dateOnlyToNoonUtc(document_date) ? document_date : null,
    mileage: mileage !== null && Number.isInteger(mileage) && mileage >= 0 && mileage <= MAX_POSTGRES_INTEGER
      ? mileage : null,
    provider: provider?.trim() || null,
    total: total_cost !== null && parseServiceCost(String(total_cost)).value !== null ? total_cost : null,
  };
}

export function parseAttributableCost(value: string, total: number | null) {
  const result = parseServiceCost(value);
  if (result.error) return result;
  if (result.value === null) return { value: null, error: "Enter an attributable amount or choose Clear recorded cost." };
  if (total !== null && result.value > total) {
    return { value: null, error: "The attributable amount cannot exceed the reviewed invoice total." };
  }
  return result;
}

type MaintenanceRow = Tables<"maintenance_items">;
type MaintenancePatch = Partial<Pick<MaintenanceRow,
  | "title" | "due_date" | "notes" | "completed_at"
  | "service_mileage" | "service_provider" | "self_performed" | "service_cost"
>>;

export function invoiceMaintenancePatch(details: ServiceDetails): MaintenancePatch {
  const patch: MaintenancePatch = {};
  if (details.date) patch.completed_at = dateOnlyToNoonUtc(details.date);
  if (details.mileage !== undefined) patch.service_mileage = details.mileage;
  if (details.performer) {
    patch.service_provider = details.performer.provider;
    patch.self_performed = details.performer.selfPerformed;
  }
  if (details.cost !== undefined) patch.service_cost = details.cost;
  return patch;
}

export async function checkInvoiceEvidence(item: MaintenanceInvoiceItem, sources: InvoiceEvidence[]) {
  const versions = new Map(sources.map((source) => [source.document_id, source.reviewed_at]));
  if (versions.size === 0) return null;
  // More than one revision of a source may be present in a draft.
  if (sources.some((source) => versions.get(source.document_id) !== source.reviewed_at)) {
    return "An invoice review changed. Review the affected invoice values again before saving.";
  }

  const ids = [...versions.keys()];
  const [linkResult, reviewResult] = await Promise.all([
    supabase.from("maintenance_item_documents")
      .select("document_id, vehicle_documents!inner(garage_id, vehicle_id)")
      .eq("maintenance_item_id", item.id)
      .eq("vehicle_id", item.vehicle_id)
      .eq("vehicle_documents.vehicle_id", item.vehicle_id)
      .eq("vehicle_documents.garage_id", item.garage_id)
      .in("document_id", ids),
    supabase.from("vehicle_document_reviews")
      .select("document_id, reviewed_at").eq("document_type", "repair_invoice").in("document_id", ids),
  ]);
  if (linkResult.error || reviewResult.error) {
    return "The invoice details could not be verified. Review them again before saving.";
  }
  if (linkResult.data.length !== ids.length || reviewResult.data.length !== ids.length
      || reviewResult.data.some((review) => versions.get(review.document_id) !== review.reviewed_at)) {
    return "A linked invoice or its review changed. Review the affected values again before saving.";
  }
  const unshared = sources.find((source) => source.requiresUnsharedInvoice);
  if (unshared) {
    const { data, error } = await supabase.from("maintenance_item_documents")
      .select("maintenance_item_id").eq("document_id", unshared.document_id)
      .eq("vehicle_id", item.vehicle_id).neq("maintenance_item_id", item.id).limit(1).maybeSingle();
    if (error) return "The invoice cost could not be verified. Review it again before saving.";
    if (data) return "This invoice is now shared. Review the service cost before saving.";
  }
  return null;
}

export async function saveMaintenanceDetails(
  item: MaintenanceInvoiceItem & Partial<Pick<MaintenanceRow, "notes">>,
  patch: MaintenancePatch,
) {
  let query = supabase.from("maintenance_items").update(patch)
    .eq("id", item.id).eq("garage_id", item.garage_id).eq("vehicle_id", item.vehicle_id);
  const keys = new Set<keyof MaintenancePatch>(["completed_at", ...Object.keys(patch) as (keyof MaintenancePatch)[]]);
  if (keys.has("self_performed") || keys.has("service_provider")) {
    keys.add("self_performed");
    keys.add("service_provider");
  }
  for (const key of keys) {
    const value = item[key];
    if (value === undefined) continue;
    query = value === null ? query.is(key, null) : query.eq(key, value);
  }
  const { data, error } = await query.select("*").maybeSingle();
  return {
    data,
    error: error?.message ?? (data ? null : "Maintenance changed or is no longer accessible. Review the current record before saving again."),
  };
}
