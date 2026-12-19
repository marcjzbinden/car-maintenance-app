"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Button, Card, StatusBadge } from "@/components/ui";
import actionStyles from "@/components/documents/VehicleDocumentsSection.module.css";
import { serviceCostFormat } from "@/lib/maintenanceInvoiceDetails";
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
  onEdit: (trigger: HTMLButtonElement) => void;
  onDelete?: (trigger: HTMLButtonElement) => void;
  onMarkCompleted?: (trigger: HTMLButtonElement) => void;
  onReopen?: () => void;
};

const statusPresentation: Record<
  MaintenanceDisplayStatus,
  { label: string; tone: "danger" | "warning" | "info" | "neutral" | "success" }
> = {
  overdue: { label: "Overdue", tone: "danger" },
  upcoming: { label: "Due soon", tone: "warning" },
  open: { label: "Scheduled", tone: "info" },
  unscheduled: { label: "Unscheduled", tone: "neutral" },
  completed: { label: "Completed", tone: "success" },
};

function formatDateOnly(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatCompletedDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatMileage(value: number) {
  return new Intl.NumberFormat(undefined, {
    maximumFractionDigits: 0,
  }).format(value);
}

export function MaintenanceItemCard({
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
  onEdit,
  onDelete,
  onMarkCompleted,
  onReopen,
}: MaintenanceItemCardProps) {
  const presentation = statusPresentation[status];
  const completed = status === "completed";
  const performer = selfPerformed ? "Self-performed" : serviceProvider?.trim() || null;
  const [showDocuments, setShowDocuments] = useState(false);
  const documentListId = useId();
  const [showActions, setShowActions] = useState(false);
  const actionId = useId();
  const actionRootRef = useRef<HTMLDivElement>(null);
  const actionTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showActions) return;

    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !actionRootRef.current?.contains(event.target)) {
        setShowActions(false);
      }
    }

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showActions]);

  function selectAction(action: (trigger: HTMLButtonElement) => void) {
    setShowActions(false);
    const trigger = actionTriggerRef.current;
    if (trigger) action(trigger);
  }

  return (
    <Card tone={completed ? "subtle" : "default"} padding="md" className={styles.card}>
      <div className={styles.content}>
        <div className={styles.details}>
          <div className={styles.headingRow}>
            <StatusBadge tone={presentation.tone}>{presentation.label}</StatusBadge>
            <h3 className={styles.title}>{title}</h3>
          </div>

          {completed && completedAt ? (
            <p className={styles.completedDate}>
              Completed {formatCompletedDate(completedAt)}
              {serviceMileage !== null ? ` · ${formatMileage(serviceMileage)} mi` : ""}
              {performer ? ` · ${performer}` : ""}
              {serviceCost !== null ? ` · ${serviceCostFormat.format(serviceCost)}` : ""}
            </p>
          ) : null}

          <p className={styles.dateContext}>
            {completed
              ? dueDate
                ? `Originally due ${formatDateOnly(dueDate)}`
                : "No original due date"
              : dueDate
                ? `Due ${formatDateOnly(dueDate)}`
                : "No due date"}
          </p>

          {notes ? <p className={styles.notes}>{notes}</p> : null}

          {linkedDocuments.length > 0 ? (
            <div className={styles.documents}>
              <button
                type="button"
                className={styles.documentsTrigger}
                aria-expanded={showDocuments}
                aria-controls={documentListId}
                onClick={() => setShowDocuments((current) => !current)}
              >
                {linkedDocuments.length} {linkedDocuments.length === 1 ? "document" : "documents"}
                <span aria-hidden="true">{showDocuments ? " −" : " +"}</span>
              </button>

              {showDocuments ? (
                <ul id={documentListId} className={styles.documentList}>
                  {linkedDocuments.map((document) => (
                    <li key={document.id} className={styles.documentItem}>
                      <span className={styles.documentFilename}>{document.filename}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onOpenLinkedDocument?.(document)}
                      >
                        Open
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className={styles.actions}>
          {completed ? (
            <Button size="sm" variant="secondary" onClick={onReopen}>
              Reopen
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={(event) => onMarkCompleted?.(event.currentTarget)}
            >
              Mark done
            </Button>
          )}
          <div
            ref={actionRootRef}
            className={actionStyles.actionMenuRoot}
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                setShowActions(false);
              }
            }}
            onKeyDown={(event) => {
              if (!showActions || event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              setShowActions(false);
              actionTriggerRef.current?.focus();
            }}
          >
            <button
              ref={actionTriggerRef}
              type="button"
              className={actionStyles.actionMenuTrigger}
              aria-label={`Maintenance actions for ${title}`}
              aria-expanded={showActions}
              aria-controls={actionId}
              onClick={() => setShowActions((current) => !current)}
            >
              <span aria-hidden="true">•••</span>
            </button>
            <div id={actionId} className={showActions ? actionStyles.actionMenu : undefined} hidden={!showActions}>
              <button type="button" className={actionStyles.actionMenuItem} onClick={() => selectAction(onEdit)}>
                Edit maintenance
              </button>
              {onDelete ? (
                <>
                  <div className={actionStyles.actionMenuSeparator} role="separator" />
                  <button
                    type="button"
                    className={`${actionStyles.actionMenuItem} ${actionStyles.actionMenuDanger}`}
                    onClick={() => selectAction(onDelete)}
                  >
                    Delete maintenance
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}
