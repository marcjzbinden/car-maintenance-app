"use client";

import { useRef, useState } from "react";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { ensureMaintenanceLink } from "@/lib/maintenanceDocumentLink";
import { Button } from "@/components/ui";
import type { Tables } from "@/lib/database.types";
import { completedAtToLocalDateInput, formatCompletedDate, formatDateOnly } from "@/lib/maintenanceDates";
import {
  checkInvoiceEvidence, invoiceMaintenancePatch, saveMaintenanceDetails,
  type InvoiceSource, type MaintenanceInvoiceItem, type ServiceDetails,
} from "@/lib/maintenanceInvoiceDetails";
import { supabase } from "@/lib/supabaseClient";
import { confirmServiceMileage } from "@/lib/vehicleMileage";
import { InvoiceDetailsFields } from "./InvoiceDetailsFields";
import styles from "./DocumentMaintenanceLinks.module.css";

type Props = {
  currentUserId: string;
  garageId: string;
  vehicleId: string;
  filename: string;
  documentId: string;
  review?: Tables<"vehicle_document_reviews">;
  maintenanceItems: MaintenanceInvoiceItem[];
  links: Tables<"maintenance_item_documents">[];
  onDocumentRelationshipsChanged: () => Promise<boolean>;
  onMaintenanceDataChanged: () => Promise<void>;
  onAnnounce: (message: string) => void;
  onRevealMaintenance: (item: MaintenanceInvoiceItem) => void;
  onCreateMaintenance?: (source: InvoiceSource, trigger: HTMLButtonElement) => void;
};

function itemContext(item: MaintenanceInvoiceItem) {
  const date = item.completed_at ? "Completed " + formatCompletedDate(item.completed_at)
    : item.due_date ? "Open \u00b7 Due " + formatDateOnly(item.due_date) : "Open \u00b7 No due date";
  return item.service_mileage === null ? date : date + " \u00b7 " + item.service_mileage.toLocaleString() + " mi";
}

export function DocumentMaintenanceLinks({
  garageId, vehicleId, currentUserId, filename, documentId, review, maintenanceItems, links,
  onDocumentRelationshipsChanged, onMaintenanceDataChanged, onAnnounce, onRevealMaintenance, onCreateMaintenance,
}: Props) {
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLButtonElement | null>(null);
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
  const sorted = (chooser ? [...available] : []).sort((a, b) => {
    if (a.completed_at && b.completed_at) return b.completed_at.localeCompare(a.completed_at) || a.id.localeCompare(b.id);
    if (a.completed_at || b.completed_at) return a.completed_at ? 1 : -1;
    return (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") || b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
  });
  const source = review && review.document_id === documentId && review.document_type === "repair_invoice" ? { filename, review, linkedItems } : undefined;
  const matches = sorted.filter((item) =>
    (item.title + " " + itemContext(item)).toLowerCase().includes(search.trim().toLowerCase()));

  function close() {
    setSearch("");
    setLimit(50);
    setChooser(false);
    setTarget(null);
    setShowLinkDetails(false);
    setLinkedInChooser(false);
    setApplyTo(null);
    setError(null);
    setReturnFocus(null);
    requestAnimationFrame(() => {
      const fallback = document.getElementById("links-" + documentId)?.querySelector("button");
      (returnFocus?.isConnected ? returnFocus : fallback)?.focus({ preventScroll: true });
    });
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
      const patch = details && invoice ? invoiceMaintenancePatch(details) : null;
      if (patch) {
        const completed = patch.completed_at ?? item.completed_at;
        const miles = patch.service_mileage ?? item.service_mileage;
        if (completed && miles !== null && (completed !== item.completed_at || miles !== item.service_mileage)
          && !await confirmServiceMileage({ garage_id: garageId, vehicle_id: vehicleId },
            currentUserId, completed, miles, report, item.id)) return;
      }
      if (createLink) {
        const result = await ensureMaintenanceLink({
          document_id: documentId, maintenance_item_id: item.id, vehicle_id: vehicleId,
        });
        if (result === "unconfirmed") {
          report("Could not confirm this link. Retry with the same maintenance item.");
          return;
        }
        if (result === "verified" && details) {
          await refresh();
          close();
          report("Link verified. No maintenance values changed. Choose Apply invoice details to review them again.");
          return;
        }
        inserted = true;
        setLinkedInChooser(true);
      }

      if (patch && invoice) {
        const freshnessError = await checkInvoiceEvidence(item, [invoice.review]);
        const updateError = freshnessError ?? (await saveMaintenanceDetails(item, patch)).error;
        if (updateError) {
          if (inserted) await refresh();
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
      if (inserted) await refresh();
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
    } catch {
      report("Could not confirm removal. Refresh the vehicle before retrying.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const detailItem = applyTo ?? (showLinkDetails ? target : null);
  const joining = chooser && !linkedInChooser;
  const fields = source && detailItem && (
    <InvoiceDetailsFields key={detailItem.id} source={source} targetId={detailItem.id}
      current={{
        date: detailItem.completed_at ? completedAtToLocalDateInput(detailItem.completed_at) : "",
        mileage: detailItem.service_mileage?.toString() ?? "",
        provider: detailItem.service_provider ?? "",
        selfPerformed: detailItem.self_performed,
        cost: detailItem.service_cost?.toFixed(2) ?? "",
      }}
      serviceFields={!!detailItem.completed_at} completeFromInvoice={!detailItem.completed_at}
      joining={joining} busy={busy} action={joining ? "Link and apply selected details" : "Apply selected details"}
      onApply={(details, invoice) => save(detailItem, details, invoice, joining)}
    />
  );

  return (
    <div className={styles.panel} id={"links-" + documentId}
      data-link-state={busy ? "busy" : chooser || applyTo ? "draft" : undefined}>
      <div className={styles.headingRow}>
        <h4 className={styles.title}>Linked maintenance records ({linkedItems.length})</h4>
        {chooser || applyTo ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
        ) : (
          <ActionMenu caption="Link maintenance" label={"Link maintenance to " + filename} disabled={busy} actions={[
            { label: "Link existing maintenance", run: (trigger) => {
              setReturnFocus(trigger);
              setError(null);
              setChooser(true);
              requestAnimationFrame(() => searchRef.current?.focus());
            } },
            source && onCreateMaintenance && {
              label: linkedItems.length ? "Create another maintenance record" : "Create maintenance record",
              disabled: linkedItems.length !== links.length,
              run: (trigger) => onCreateMaintenance(source, trigger),
            },
          ]} />
        )}
      </div>
      {linkedItems.length > 0 && (
        <ul className={styles.linkedList}>
          {linkedItems.map((item) => (
            <li className={styles.linkedEntry} key={item.id}>
              <div className={styles.linkedItem}>
                <div>
                  <button type="button" className={styles.recordLink} onClick={() => onRevealMaintenance(item)}>
                    {item.title}
                  </button>
                  <p className={styles.itemMeta}>{itemContext(item)}</p>
                </div>
                <ActionMenu label={"Link actions for " + item.title} disabled={busy || chooser || !!applyTo}
                  actions={[
                    source && { label: "Apply invoice details", run: (trigger) => {
                      setReturnFocus(trigger);
                      setError(null);
                      setApplyTo(item);
                      requestAnimationFrame(() => document.getElementById("apply-" + documentId)?.focus());
                    } },
                    { label: "Unlink", run: () => void unlink(item) },
                  ]}
                />
              </div>
              {applyTo?.id === item.id && (
                <div id={"apply-" + documentId} tabIndex={-1}>
                  {fields}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {chooser && (
        <div className={styles.chooser}>
          <fieldset className={styles.fieldset} disabled={busy || linkedInChooser}>
            <legend className={styles.legend}>Choose maintenance</legend>
            <input type="search" className={styles.search} ref={searchRef} value={search}
              aria-label="Search maintenance" placeholder="Search maintenance"
              onChange={(event) => { setSearch(event.target.value); setLimit(50); }} />
            <div className={styles.options}>
              {["Open", "Completed"].map((group) => {
                const results = matches.filter((item) => !!item.completed_at === (group === "Completed"));
                return results.length > 0 && (
                  <div key={group}>
                    <h5 className={styles.legend}>{group}</h5>
                    {results.slice(0, limit).map((item) => (
                      <label className={styles.option} key={item.id}>
                        <input type="radio" name={"maintenance-link-" + documentId} value={item.id}
                          checked={target?.id === item.id} disabled={linkedIds.has(item.id)}
                          onChange={() => { setTarget(item); setShowLinkDetails(false); setError(null); }} />
                        <span className={styles.optionCopy}>
                          <span className={styles.itemTitle}>{item.title}</span>
                          <span className={styles.itemMeta}>{itemContext(item)}</span>
                        </span>
                        {linkedIds.has(item.id) && <span>Linked</span>}
                      </label>
                    ))}
                    {results.length > limit && (
                      <Button size="sm" onClick={() => setLimit(limit + 50)}>Show more {group.toLowerCase()} items</Button>
                    )}
                  </div>
                );
              })}
              {!matches.length && <p className={styles.emptyCopy}>No matching maintenance.</p>}
            </div>
          </fieldset>
          {target && (!linkedIds.has(target.id) || linkedInChooser) && (
            <>
              <p className={styles.itemTitle}>Selected {target.title} ({itemContext(target)})</p>
              {!linkedInChooser && (
                <div className={styles.linkedActions}>
                  <Button size="sm" variant="primary" disabled={busy}
                    onClick={() => void save(target, undefined, source, true)}>Link maintenance</Button>
                  {source && (
                    <Button size="sm" variant="ghost" disabled={busy} aria-expanded={showLinkDetails}
                      onClick={() => setShowLinkDetails(!showLinkDetails)}>
                      {showLinkDetails ? "Hide invoice details" : "Choose invoice details"}
                    </Button>
                  )}
                </div>
              )}
              {fields}
            </>
          )}
        </div>
      )}
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}
