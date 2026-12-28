import { supabase } from "@/lib/supabaseClient";

type Link = { vehicle_id: string; document_id: string; maintenance_item_id: string };

function matches(row: Link | null, intended: Link) {
  return row?.document_id === intended.document_id &&
    row.maintenance_item_id === intended.maintenance_item_id &&
    row.vehicle_id === intended.vehicle_id;
}

// A duplicate or lost response is only recoverable when this session can read the exact pair.
export async function ensureMaintenanceLink(link: Link) {
  const columns = "vehicle_id,document_id,maintenance_item_id";
  try {
    const { data, error } = await supabase.from("maintenance_item_documents")
      .insert(link).select(columns).maybeSingle();
    if (!error && matches(data, link)) return "created";
  } catch {
    // The server may have committed the insert before the connection failed.
  }
  try {
    const { data, error } = await supabase.from("maintenance_item_documents")
      .select(columns).match(link).maybeSingle();
    if (!error && matches(data, link)) return "verified";
  } catch {
    // Retain the user's selection for another attempt.
  }
  return "unconfirmed";
}
