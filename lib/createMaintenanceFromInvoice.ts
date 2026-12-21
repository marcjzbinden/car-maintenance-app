import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { getLocalDateInputValue } from "@/lib/maintenanceDates";
import { getInvoiceValues, type InvoiceSource } from "@/lib/maintenanceInvoiceDetails";
import { supabase } from "@/lib/supabaseClient";

const functionName = "create_completed_maintenance_from_invoice";
type PublicSchema = Database["public"];
type Functions = PublicSchema["Functions"];
type GeneratedFunction = Functions[typeof functionName];
type NullableFields = "p_notes" | "p_service_cost" | "p_service_mileage" | "p_service_provider";

export type InvoiceCreationRequest = Omit<GeneratedFunction["Args"], NullableFields> & {
  [Field in NullableFields]: GeneratedFunction["Args"][Field] | null;
};

type InvoiceRpcDatabase = {
  public: Omit<PublicSchema, "Functions"> & {
    Functions: Omit<Functions, typeof functionName> & {
      [functionName]: Omit<GeneratedFunction, "Args"> & { Args: InvoiceCreationRequest };
    };
  };
};

export function createMaintenanceFromInvoice(request: InvoiceCreationRequest) {
  // The generator omits SQL argument nullability. Keep the correction at this RPC boundary.
  const client = supabase as unknown as Pick<SupabaseClient<InvoiceRpcDatabase>, "rpc">;
  return client.rpc(functionName, request).abortSignal(AbortSignal.timeout(12_000));
}

export function invoiceCreationDefaults(source: InvoiceSource) {
  const { date, mileage, provider, total } = getInvoiceValues(source.review);
  const work = [...new Set(source.review.completed_work.map((entry) => entry.trim()).filter(Boolean))];
  const first = work[0]?.replace(/\s+/g, " ") ?? "";
  const title = first.length <= 80 ? first : (first.slice(0, 79).replace(/\s+\S*$/, "") + "…");
  return {
    title,
    notes: work.join("\n"),
    date: date && date <= getLocalDateInputValue() ? date : "",
    mileage: mileage?.toString() ?? "",
    provider: provider ?? "",
    cost: source.linkedItems.length ? "" : total?.toFixed(2) ?? "",
  };
}

export function invoiceLinkCosts(source: InvoiceSource) {
  return Object.fromEntries(source.linkedItems.map((item) => [item.id, item.service_cost]));
}
