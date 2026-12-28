"use client";

import { useId, useRef, useState } from "react";
import { formatCompletedDate, formatDateOnly } from "@/lib/maintenanceDates";
import { Button } from "@/components/ui";
import { serviceCostFormat } from "@/lib/maintenanceInvoiceDetails";
import { ActionMenu } from "@/components/ui/ActionMenu";
import styles from "./MaintenanceItemCard.module.css";

export type MaintenanceDisplayStatus =
  | "overdue"
  | "upcoming"
  | "open"
  | "unscheduled"
  | "completed";

export type LinkedMaintenanceDocument = {
  id: string;
  filename: string;
  storagePath: string;
};

type MaintenanceItemCardProps = {
  itemId: string;
  title: string;
  status: MaintenanceDisplayStatus;
  dueDate: string | null;
  completedAt: string | null;
  serviceMileage: number | null;
  serviceCost: number | null;
  serviceProvider: string | null;
  selfPerformed: boolean;
  notes: string | null;
  linkedDocuments?: LinkedMaintenanceDocument[];
  onOpenLinkedDocument?: (document: LinkedMaintenanceDocument) => void;
  onAttach: (trigger: HTMLButtonElement) => void;
  onEdit: (trigger: HTMLButtonElement) => void;
  onDelete?: (trigger: HTMLButtonElement) => void;
  onMarkCompleted?: (trigger: HTMLButtonElement) => void;
  onReopen?: () => void;
};

const urgencyLabels = {
  overdue: "Overdue",
  upcoming: "Due soon",
  open: "Scheduled",
  unscheduled: "Unscheduled",
};

function formatMileage(value: number) {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 0,
  }).format(value);
}

export function MaintenanceItemCard({
  itemId,
  title,
  status,
  dueDate,
  completedAt,
  serviceMileage,
  serviceCost,
  serviceProvider,
  selfPerformed,
  notes,
  linkedDocuments = [],
  onOpenLinkedDocument,
  onAttach,
  onEdit,
  onDelete,
  onMarkCompleted,
  onReopen,
}: MaintenanceItemCardProps) {
  const completed = status === "completed";
  const performer = selfPerformed ? "Self-performed" : serviceProvider?.trim() || null;
  const [expanded, setExpanded] = useState(false);
  const [showDocuments, setShowDocuments] = useState(false);
  const detailsId = useId();
  const documentsId = useId();
  const documentTrigger = useRef<HTMLButtonElement>(null);
  const single = linkedDocuments.length === 1;

  return (
    <div
      className={styles.row}
      onKeyDown={(event) => {
        if (event.key === "Escape" && showDocuments && completed && !single) {
          setShowDocuments(false);
          documentTrigger.current?.focus();
        }
      }}
    >
      <div className={styles.summary}>
        <button
          type="button"
          id={"maintenance-" + itemId}
          className={styles.disclosure}
          aria-expanded={expanded}
          aria-controls={linkedDocuments.length ? detailsId + " " + documentsId : detailsId}
          onClick={() => {
            setShowDocuments(!expanded);
            setExpanded(!expanded);
          }}
        >
          <svg className={styles.chevron} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          </svg>
          <span className={styles.description}>
            <span className={styles.title}>{title}</span>
            <span className={styles.context}>
              {completed ? (
                <>
                  {completedAt && formatCompletedDate(completedAt)}
                  {serviceMileage !== null && <> &middot; {formatMileage(serviceMileage)} mi</>}
                </>
              ) : (
                <>
                  <span data-status={status}>{urgencyLabels[status]}</span>
                  {dueDate && <> &middot; {formatDateOnly(dueDate)}</>}
                  {linkedDocuments.length > 0 && (
                    <> &middot; {linkedDocuments.length} {single ? "document" : "documents"}</>
                  )}
                </>
              )}
            </span>
          </span>
        </button>

        {!completed ? (
          <Button size="sm" onClick={(event) => onMarkCompleted?.(event.currentTarget)}>
            Mark done
          </Button>
        ) : linkedDocuments.length > 0 && (
          <button
            ref={documentTrigger}
            type="button"
            className={styles.documents}
            aria-label={single
              ? "Open " + linkedDocuments[0].filename + " for " + title
              : "Linked documents for " + title + " (" + linkedDocuments.length + ")"}
            aria-expanded={single ? undefined : showDocuments}
            aria-controls={single ? undefined : documentsId}
            onClick={() => {
              if (single) onOpenLinkedDocument?.(linkedDocuments[0]);
              else setShowDocuments(!showDocuments);
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 11 11 21a6 6 0 0 1-8.5-8.5L13 2a4 4 0 0 1 5.7 5.7L8.2 18.2a2 2 0 0 1-2.8-2.8L15 6"
                fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            {linkedDocuments.length}
          </button>
        )}
        {completed && serviceCost !== null && (
          <span className={styles.cost}>{serviceCostFormat.format(serviceCost)}</span>
        )}
        <ActionMenu label={"More actions for " + title} actions={[
          { label: "Edit maintenance", run: onEdit },
          { label: "Attach document", run: onAttach },
          completed && onReopen && { label: "Reopen", run: onReopen },
          onDelete && { label: "Delete maintenance", danger: true, run: onDelete },
        ]} />
      </div>

      <div id={detailsId} hidden={!expanded} className={styles.details}>
        {performer && <p><span className={styles.label}>Service provider</span>{performer}</p>}
        {completed && dueDate && <p>Originally due {formatDateOnly(dueDate)}</p>}
        {notes?.trim() && <p className={styles.notes}><span className={styles.label}>Notes</span>{notes}</p>}
      </div>
      {linkedDocuments.length > 0 && (
        <ul id={documentsId} hidden={!showDocuments} className={styles.files} aria-label={"Documents for " + title}>
          <li className={styles.label}>Attached documents</li>
          {showDocuments && linkedDocuments.map((doc) => (
            <li key={doc.id}>
              <button type="button" onClick={() => onOpenLinkedDocument?.(doc)}>
                {doc.filename} <span aria-hidden="true">&#8599;</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
