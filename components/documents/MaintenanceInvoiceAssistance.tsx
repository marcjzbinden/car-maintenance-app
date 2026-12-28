"use client";

import { Button } from "@/components/ui";
import { getLocalDateInputValue } from "@/lib/maintenanceDates";
import {
  formatInvoiceDate, getInvoiceValues, parseServiceCost, serviceCostFormat,
  type InvoiceSource, type ServiceDetails, type ServiceDraft,
} from "@/lib/maintenanceInvoiceDetails";
import { SharedInvoiceCostWarning } from "./InvoiceDetailsFields";
import styles from "./InvoiceDetailsFields.module.css";

type ApplyDetails = (details: ServiceDetails) => void;
function invoiceDescription(source: InvoiceSource) {
  const { provider, date, mileage } = getInvoiceValues(source.review);
  return [provider, date && formatInvoiceDate(date), mileage !== null && `${mileage.toLocaleString()} mi`]
    .filter(Boolean).join(" · ");
}

export function MaintenanceInvoiceSummary({
  sources, selected, onSelect, linked, loading, error, current, dateIsDefault, savedValuesUnchanged,
  shared, busy, onApply,
}: {
  sources: InvoiceSource[];
  selected?: InvoiceSource;
  onSelect: (documentId: string) => void;
  linked: boolean;
  loading: boolean;
  error: string | null;
  current: ServiceDraft;
  dateIsDefault: boolean;
  savedValuesUnchanged: boolean;
  shared: boolean;
  busy: boolean;
  onApply: ApplyDetails;
}) {
  if (error) return <p className={styles.summary}>Linked invoice details could not be loaded.</p>;
  if (loading) return <p className={styles.summary}>Checking linked invoice details…</p>;
  if (!sources.length) return linked ? <p className={styles.summary}>No saved repair invoice review available.</p> : null;

  return (
    <section className={styles.assistance} aria-label="Reviewed invoice assistance">
      {sources.length > 1 ? (
        <label className={styles.amount}>
          Reviewed invoice
          <select className={styles.input} value={selected?.review.document_id ?? ""}
            disabled={busy} onChange={(event) => onSelect(event.target.value)}>
            <option value="">Select a reviewed invoice</option>
            {sources.map((source) => {
              const { date } = getInvoiceValues(source.review);
              return (
                <option key={source.review.document_id} value={source.review.document_id}>
                  {source.filename}{date ? ` · ${formatInvoiceDate(date)}` : ""}
                </option>
              );
            })}
          </select>
        </label>
      ) : null}
      {selected ? (
        <InvoiceAutofill source={selected} {...{ current, dateIsDefault, savedValuesUnchanged, shared, busy, onApply }} />
      ) : null}
    </section>
  );
}

function InvoiceAutofill({
  source, current, dateIsDefault, savedValuesUnchanged, shared, busy, onApply,
}: {
  source: InvoiceSource;
  current: ServiceDraft;
  dateIsDefault: boolean;
  savedValuesUnchanged: boolean;
  shared: boolean;
  busy: boolean;
  onApply: ApplyDetails;
}) {
  const { date, mileage, provider, total } = getInvoiceValues(source.review);
  const completionDate = date && date <= getLocalDateInputValue() ? date : null;
  const invoiceProvider = current.selfPerformed ? null : provider;
  const autofillCost = !shared ? total : null;
  const details: ServiceDetails = {};
  const replacements: string[] = [];

  if (completionDate && completionDate !== current.date) {
    details.date = completionDate;
    if (current.date && !dateIsDefault) replacements.push("Completion date");
  }
  const currentMileage = /^\d+$/.test(current.mileage) ? Number(current.mileage) : null;
  if (mileage !== null && currentMileage !== mileage) {
    details.mileage = mileage;
    if (current.mileage) replacements.push("Service mileage");
  }
  if (invoiceProvider && invoiceProvider !== current.provider.trim()) {
    details.performer = { provider: invoiceProvider, selfPerformed: false };
    if (current.provider.trim()) replacements.push("Provider / shop");
  }
  if (autofillCost !== null && parseServiceCost(current.cost).value !== autofillCost) {
    details.cost = autofillCost;
    if (current.cost.trim()) replacements.push("Service cost");
  }

  const hasChanges = Object.keys(details).length > 0;
  // Compare the selected review to saved values only. No provenance is recorded.
  const matches = savedValuesUnchanged && !hasChanges && !current.selfPerformed
    && !!completionDate && mileage !== null && !!provider && total !== null && !shared;
  const summary = [
    invoiceDescription(source), total === null ? null : `Invoice total ${serviceCostFormat.format(total)}`,
  ].filter(Boolean).join(" · ");

  return (
    <div className={styles.summaryRow}>
      <div>
        <p className={styles.summaryTitle} title={source.filename}>
          {matches ? <><span aria-hidden="true">&#10003; </span>Invoice details match</> : "Reviewed invoice available"}
        </p>
        {summary ? (
          <p className={styles.summary}>{summary}{details.cost !== undefined ? " (included in autofill)" : ""}</p>
        ) : null}
      </div>
      {hasChanges ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
          if (confirmInvoiceReplacement(replacements)) onApply(details);
        }}>Use invoice details</Button>
      ) : null}
    </div>
  );
}

function confirmInvoiceReplacement(fields: string[]) {
  return !fields.length || window.confirm(`Replace these draft fields with invoice values?\n\n${fields.join("\n")}`);
}

export function InvoiceAutofillFeedback({ message, canUndo, busy, onUndo }: {
  message: string;
  canUndo: boolean;
  busy: boolean;
  onUndo: () => void;
}) {
  return (
    <div className={`${styles.autofillFeedback} ${message ? "" : styles.announcement}`}>
      <p className={styles.summary} role="status">{message}</p>
      {canUndo ? <Button size="sm" variant="secondary" disabled={busy} onClick={onUndo}>Undo</Button> : null}
    </div>
  );
}

export function SharedMaintenanceInvoiceCost({
  source, targetId, current, busy, onApply,
}: {
  source: InvoiceSource;
  targetId: string;
  current: string;
  busy: boolean;
  onApply: ApplyDetails;
}) {
  const { total } = getInvoiceValues(source.review);
  return (
    <div className={styles.costAssistance}>
      <SharedInvoiceCostWarning source={source} targetId={targetId}
        summary="This invoice covers multiple linked records. Enter only the cost for this service." />
      {total !== null && parseServiceCost(current).value !== total ? (
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => {
          if (confirmInvoiceReplacement(current.trim() ? ["Service cost"] : [])) onApply({ cost: total });
        }}>Use full invoice total — {serviceCostFormat.format(total)}</Button>
      ) : null}
    </div>
  );
}
