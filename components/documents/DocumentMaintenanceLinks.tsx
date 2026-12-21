"use client";

import { type MouseEvent, useRef, useState } from "react";
import { Button, Card, StatusBadge } from "@/components/ui";
import type { Tables } from "@/lib/database.types";
import { completedAtToLocalDateInput } from "@/lib/maintenanceDates";
import {
  checkInvoiceEvidence, invoiceMaintenancePatch, saveMaintenanceDetails,
  type InvoiceSource, type MaintenanceInvoiceItem, type ServiceDetails,
} from "@/lib/maintenanceInvoiceDetails";
import { supabase } from "@/lib/supabaseClient";
import { InvoiceDetailsFields } from "./InvoiceDetailsFields";
import styles from "./DocumentMaintenanceLinks.module.css";

type Props = {
  garageId: string;
  vehicleId: string;
  filename: string;
  review: Tables<"vehicle_document_reviews">;
  maintenanceItems: MaintenanceInvoiceItem[];
  links: Tables<"maintenance_item_documents">[];
  onDocumentRelationshipsChanged: () => Promise<boolean>;
  onMaintenanceDataChanged: () => Promise<void>;
  onAnnounce: (message: string) => void;
  onCreateMaintenance?: (source: InvoiceSource, trigger: HTMLButtonElement) => void;
};

function itemContext(item: MaintenanceInvoiceItem) {
  if (item.completed_at) return "Completed " + completedAtToLocalDateInput(item.completed_at);
  return item.due_date ? "Due " + item.due_date : "No due date";
}

export function DocumentMaintenanceLinks({
  garageId, vehicleId, filename, review, maintenanceItems, links,
  onDocumentRelationshipsChanged, onMaintenanceDataChanged, onAnnounce, onCreateMaintenance,
}: Props) {
  const documentId = review.document_id;
  const [chooser, setChooser] = useState(false);
  const [target, setTarget] = useState<MaintenanceInvoiceItem | null>(null);
  const [showLinkDetails, setShowLinkDetails] = useState(false);
  const [linkedInChooser, setLinkedInChooser] = useState(false);
  const [applyTo, setApplyTo] = useState<MaintenanceInvoiceItem | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const linkedIds = new Set(links.map((link) => link.maintenance_item_id));
  if (linkedInChooser && target) linkedIds.add(target.id);
  const available = maintenanceItems.filter((item) => item.vehicle_id === vehicleId && item.garage_id === garageId);
  const linkedItems = available.filter((item) => linkedIds.has(item.id));
  const sorted = [...available].sort((a, b) => {
    if (a.completed_at && b.completed_at) return b.completed_at.localeCompare(a.completed_at);
    if (a.completed_at || b.completed_at) return a.completed_at ? 1 : -1;
    return (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at);
  });
  const source: InvoiceSource = { filename, review, linkedItems };

  function createMaintenance(event: MouseEvent<HTMLButtonElement>) {
    onCreateMaintenance?.(source, event.currentTarget);
  }

  function close() {
    setChooser(false);
    setTarget(null);
    setShowLinkDetails(false);
    setLinkedInChooser(false);
    setApplyTo(null);
    setError(null);
  }

  async function refresh() {
    const results = await Promise.allSettled([onDocumentRelationshipsChanged(), onMaintenanceDataChanged()]);
    return results.some((result) => result.status === "rejected" || result.value === false);
  }

  function report(message: string) {
    setError(message);
    onAnnounce(message);
  }

  async function save(item: MaintenanceInvoiceItem, details?: ServiceDetails, invoice = source, createLink = false) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let inserted = false;
    try {
      if (createLink) {
        const { error: linkError } = await supabase.from("maintenance_item_documents").insert({
          document_id: documentId, maintenance_item_id: item.id, vehicle_id: vehicleId,
        });
        if (linkError) {
          report(linkError.code === "23505" ? "This maintenance item is already linked." : linkError.message);
          return;
        }
        inserted = true;
        setLinkedInChooser(true);
      }

      if (details) {
        const patch = invoiceMaintenancePatch(details);
        const freshnessError = await checkInvoiceEvidence(item, [invoice.review]);
        const updateError = freshnessError ?? (await saveMaintenanceDetails(item, patch)).error;
        if (updateError) {
          report((inserted ? "Document linked, but maintenance details were not updated. "
            : "Maintenance details were not updated. ") + updateError + " Reload the vehicle to review the current data.");
          return;
        }
      }

      const refreshFailed = await refresh();
      close();
      if (refreshFailed) {
        report("Saved, but the display could not be refreshed. Reload the page to verify.");
      } else {
        onAnnounce(inserted
          ? details ? "Document linked and selected maintenance details updated." : "Document linked to maintenance."
          : "Selected invoice details applied to maintenance.");
      }
    } catch {
      report(inserted
        ? "Document linked, but the maintenance update could not be confirmed. Reload to verify."
        : "The change could not be confirmed. Reload to verify.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function unlink(item: MaintenanceInvoiceItem) {
    if (busyRef.current || !window.confirm('Unlink "' + item.title + '" from this document? The document and maintenance item will be kept.')) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const { data, error: unlinkError } = await supabase.from("maintenance_item_documents").delete()
        .eq("document_id", documentId).eq("maintenance_item_id", item.id).eq("vehicle_id", vehicleId)
        .select("maintenance_item_id").maybeSingle();
      if (unlinkError || !data) {
        report(unlinkError?.message ?? "The maintenance link could not be removed.");
        return;
      }
      close();
      if (await refresh()) report("Maintenance unlinked. Reload the page to refresh the display.");
      else onAnnounce("Maintenance unlinked. The document and maintenance record were kept.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function fields(item: MaintenanceInvoiceItem, action: string, joining = false) {
    return (
      <InvoiceDetailsFields key={item.id} source={source} targetId={item.id}
        current={{
          date: item.completed_at ? completedAtToLocalDateInput(item.completed_at) : "",
          mileage: item.service_mileage?.toString() ?? "",
          provider: item.service_provider ?? "",
          selfPerformed: item.self_performed,
          cost: item.service_cost?.toFixed(2) ?? "",
        }}
        serviceFields={!!item.completed_at} completeFromInvoice={!item.completed_at}
        joining={joining} busy={busy} action={action}
        onApply={(details, invoice) => save(item, details, invoice, joining)}
      />
    );
  }

  return (
    <Card tone="subtle" padding="md" className={styles.panel}>
      <div className={styles.headingRow}>
        <div className={styles.heading}>
          <h4 className={styles.title}>Linked maintenance</h4>
          <StatusBadge tone="neutral">{linkedItems.length}</StatusBadge>
        </div>
        <div className={styles.linkedActions}>
          <Button size="sm" variant="secondary" disabled={busy} aria-expanded={chooser}
            aria-controls={"maintenance-link-chooser-" + documentId}
            onClick={() => { close(); if (!chooser) setChooser(true); }}>
            {chooser ? "Close" : "Link existing maintenance"}
          </Button>
          {onCreateMaintenance ? (
            <Button size="sm" variant="secondary" disabled={busy || linkedItems.length !== links.length}
              aria-controls="add-maintenance-panel" onClick={createMaintenance}>
              {linkedItems.length ? "Create another maintenance record" : "Create maintenance record"}
            </Button>
          ) : null}
        </div>
      </div>
      {linkedItems.length ? (
        <ul className={styles.linkedList}>
          {linkedItems.map((item) => {
            const applying = applyTo?.id === item.id;
            return (
              <li className={styles.linkedEntry} key={item.id}>
                <div className={styles.linkedItem}>
                  <div>
                    <p className={styles.itemTitle}>{item.title}</p>
                    <p className={styles.itemMeta}>{itemContext(item)}</p>
                  </div>
                  <div className={styles.linkedActions}>
                    <Button size="sm" variant="secondary" disabled={busy} aria-expanded={applying}
                      aria-controls={"apply-invoice-details-" + documentId + "-" + item.id}
                      onClick={() => { close(); if (!applying) setApplyTo(item); }}>
                      {applying ? "Close" : "Apply invoice details"}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void unlink(item)}>Unlink</Button>
                  </div>
                </div>
                {applying ? <div id={"apply-invoice-details-" + documentId + "-" + item.id}>{fields(applyTo, "Apply selected details")}</div> : null}
              </li>
            );
          })}
        </ul>
      ) : <p className={styles.emptyCopy}>No maintenance records linked yet.</p>}
      {chooser ? (
        <div className={styles.chooser} id={"maintenance-link-chooser-" + documentId}>
          <fieldset className={styles.fieldset} disabled={busy || linkedInChooser}>
            <legend className={styles.legend}>Choose maintenance</legend>
            {sorted.length ? (
              <div className={styles.options}>
                {sorted.map((item) => (
                  <label className={styles.option} key={item.id}>
                    <input type="radio" name={"maintenance-link-" + documentId} value={item.id}
                      checked={target?.id === item.id} disabled={linkedIds.has(item.id)}
                      onChange={() => { setTarget(item); setShowLinkDetails(false); setError(null); }} />
                    <span className={styles.optionCopy}>
                      <span className={styles.optionTitleRow}>
                        <span className={styles.itemTitle}>{item.title}</span>
                        {linkedIds.has(item.id) ? <StatusBadge tone="neutral">Linked</StatusBadge> : null}
                      </span>
                      <span className={styles.itemMeta}>{itemContext(item)}</span>
                    </span>
                  </label>
                ))}
              </div>
            ) : <p className={styles.emptyCopy}>No maintenance records for this vehicle.</p>}
          </fieldset>
          {target && (!linkedIds.has(target.id) || linkedInChooser) ? (
            <>
              {!linkedInChooser ? (
                <div className={styles.linkedActions}>
                  <Button size="sm" variant="secondary" disabled={busy}
                    onClick={() => void save(target, undefined, source, true)}>Link maintenance</Button>
                  <Button size="sm" variant="ghost" disabled={busy} aria-expanded={showLinkDetails}
                    aria-controls={`new-link-invoice-details-${documentId}`}
                    onClick={() => setShowLinkDetails(!showLinkDetails)}>
                    {showLinkDetails ? "Hide invoice details" : "Choose invoice details"}
                  </Button>
                </div>
              ) : null}
              {showLinkDetails ? (
                <div id={`new-link-invoice-details-${documentId}`}>
                  {fields(target, linkedInChooser ? "Apply selected details" : "Link and apply selected details", !linkedInChooser)}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </Card>
  );
}
