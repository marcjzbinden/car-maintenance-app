"use client";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams, useRouter } from "next/navigation";
import {
  MaintenanceItemCard,
  type LinkedMaintenanceDocument,
  type MaintenanceDisplayStatus,
} from "@/components/maintenance/MaintenanceItemCard";
import {
  InvoiceAutofillFeedback, MaintenanceInvoiceSummary, SharedMaintenanceInvoiceCost,
} from "@/components/documents/MaintenanceInvoiceAssistance";
import { SharedInvoiceCostWarning } from "@/components/documents/InvoiceDetailsFields";
import { AttachDocumentDialog } from "@/components/documents/AttachDocumentDialog";
import { VehicleDocumentsSection, type DocumentLibraryHandle } from "@/components/documents/VehicleDocumentsSection";
import { AppShell, Button, Card, PageHeader, StatusBadge } from "@/components/ui";
import {
  createMaintenanceFromInvoice, invoiceCreationDefaults, invoiceLinkCosts, type InvoiceCreationRequest,
} from "@/lib/createMaintenanceFromInvoice";
import { resolveAuthenticatedGarage } from "@/lib/garageSetup";
import {
  completedAtToLocalDateInput,
  dateOnlyToNoonUtc,
  getLocalDateInputValue,
} from "@/lib/maintenanceDates";
import { supabase } from "@/lib/supabaseClient";
import {
  checkInvoiceEvidence, formatInvoiceDate, getInvoiceValues, parseServiceCost,
  saveMaintenanceDetails, serviceCostFormat,
  type InvoiceEvidence, type InvoiceSource, type ServiceDetails, type ServiceDraft,
} from "@/lib/maintenanceInvoiceDetails";
import { getStatus } from "@/lib/maintenanceDates";
import { MAX_POSTGRES_INTEGER, parseMileage as parseServiceMileage } from "@/lib/mileage";
import { confirmServiceMileage, loadVehicleMaintenance } from "@/lib/vehicleMileage";
import { MileageSection } from "./MileageSection";
import { VehicleHeader, type VehicleRow } from "./VehicleHeader";
import { useVehicleDocuments } from "@/lib/useVehicleDocuments";
import { createUuidV4 } from "@/lib/uuid";
import { createVehicleDocumentSignedUrl } from "@/lib/vehicleDocumentAccess";
import styles from "./vehicle-detail.module.css";

type MaintenanceRow = {
  id: string;
  garage_id: string;
  vehicle_id: string;
  title: string;
  due_date: string | null;
  completed_at: string | null;
  service_cost: number | null;
  service_mileage: number | null;
  service_provider: string | null;
  self_performed: boolean;
  notes: string | null;
  created_at: string;
};

const urgencyRank: Record<Exclude<MaintenanceDisplayStatus, "completed">, number> = {
  overdue: 0,
  upcoming: 1,
  open: 2,
  unscheduled: 3,
};

type AddMaintenanceMode = "open" | "completed";
type InvoiceDraftField = keyof ServiceDetails;
type DraftInvoiceEvidence = Partial<Record<InvoiceDraftField, InvoiceEvidence>>;
type InvoiceAutofillSnapshot = {
  previous: ServiceDraft;
  fields: InvoiceDraftField[];
  evidence: DraftInvoiceEvidence;
  dateIsDefault: boolean;
};

function ServiceCostField({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className={styles.label}>
      <span>
        Service cost <span className={styles.optional}>(optional) · USD</span>
      </span>
      <input
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        className={styles.input}
      />
    </label>
  );
}

type PerformerFieldsProps = {
  provider: string;
  selfPerformed: boolean;
  disabled?: boolean;
  onProviderChange: (value: string) => void;
  onSelfPerformedChange: (value: boolean) => void;
};

function PerformerFields({
  provider,
  selfPerformed,
  disabled = false,
  onProviderChange,
  onSelfPerformedChange,
}: PerformerFieldsProps) {
  return (
    <div className={styles.performerFields}>
      <label className={styles.label}>
        Provider / shop <span className={styles.optional}>(optional)</span>
        <input
          value={provider}
          disabled={disabled || selfPerformed}
          className={styles.input}
          onChange={(event) => {
            onProviderChange(event.target.value);
            if (event.target.value && selfPerformed) {
              onSelfPerformedChange(false);
            }
          }}
        />
      </label>

      <label className={styles.selfPerformedChoice}>
        <input
          type="checkbox"
          checked={selfPerformed}
          disabled={disabled}
          onChange={(event) => {
            const checked = event.target.checked;
            onSelfPerformedChange(checked);
            if (checked) onProviderChange("");
          }}
        />
        <span>Self-performed</span>
      </label>
    </div>
  );
}

const views = ["Overview", "History", "Documents"] as const;
type VehicleView = (typeof views)[number];

export default function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <VehicleDetail key={id} vehicleId={id} />;
}

function VehicleDetail({ vehicleId }: { vehicleId: string }) {
  const historyPanel = useRef<HTMLDivElement>(null);
  const [historyStart, setHistoryStart] = useState(0);
  const [maintenanceError, setMaintenanceError] = useState(false);
  const [view, setView] = useState<VehicleView>("Overview");
  const libraryRef = useRef<DocumentLibraryHandle>(null);

  function goToView(next: VehicleView) {
    setView(next);
    document.getElementById("tab-" + next)?.focus();
  }

  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [vehicle, setVehicle] = useState<VehicleRow | null>(null);
  const [items, setItems] = useState<MaintenanceRow[]>([]);
  const [ownedGarageId, setOwnedGarageId] = useState<string | null>(null);
  const documentData = useVehicleDocuments(vehicle?.id === vehicleId && userId ? vehicle.garage_id : null, vehicleId);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const [invoiceEvidence, setInvoiceEvidence] = useState<DraftInvoiceEvidence>({});
  const [invoiceUndo, setInvoiceUndo] = useState<InvoiceAutofillSnapshot | null>(null);
  const [invoiceNotice, setInvoiceNotice] = useState("");
  const [invoiceConflict, setInvoiceConflict] = useState(false);
  const maintenanceSaveRef = useRef(false);

  const [showAddItem, setShowAddItem] = useState(false);
  const [invoiceDraft, setInvoiceDraft] = useState<{ id: string; source: InvoiceSource } | null>(null);
  const [invoiceNeedsReview, setInvoiceNeedsReview] = useState(false);
  const [invoiceRefreshed, setInvoiceRefreshed] = useState(false);
  const [confirmAdditionalRecord, setConfirmAdditionalRecord] = useState(false);
  const [confirmSharedCost, setConfirmSharedCost] = useState(false);
  const [uncertainInvoiceSave, setUncertainInvoiceSave] = useState<InvoiceCreationRequest | null>(null);
  const invoiceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [title, setTitle] = useState("");
  const [addMode, setAddMode] = useState<AddMaintenanceMode>("open");
  const [dueDate, setDueDate] = useState("");
  const [completionDate, setCompletionDate] = useState(getLocalDateInputValue);
  const [serviceMileage, setServiceMileage] = useState("");
  const [serviceCost, setServiceCost] = useState("");
  const [serviceProvider, setServiceProvider] = useState("");
  const [selfPerformed, setSelfPerformed] = useState(false);
  const [notes, setNotes] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addAnnouncement, setAddAnnouncement] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const addingRef = useRef(false);
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const addTitleInputRef = useRef<HTMLInputElement>(null);

  const [editingItem, setEditingItem] = useState<MaintenanceRow | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editCompletionDate, setEditCompletionDate] = useState("");
  const [originalEditCompletionDate, setOriginalEditCompletionDate] = useState("");
  const [editServiceMileage, setEditServiceMileage] = useState("");
  const [editServiceCost, setEditServiceCost] = useState("");
  const [editServiceProvider, setEditServiceProvider] = useState("");
  const [editSelfPerformed, setEditSelfPerformed] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editTitleInputRef = useRef<HTMLInputElement>(null);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [completingItem, setCompletingItem] = useState<MaintenanceRow | null>(null);
  const [completeDate, setCompleteDate] = useState("");
  const [completeDateIsDefault, setCompleteDateIsDefault] = useState(true);
  const [completeMileage, setCompleteMileage] = useState("");
  const [completeServiceCost, setCompleteServiceCost] = useState("");
  const [completeProvider, setCompleteProvider] = useState("");
  const [completeSelfPerformed, setCompleteSelfPerformed] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const completeHeadingRef = useRef<HTMLHeadingElement>(null);
  const completeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const maintenanceHistoryHeadingRef = useRef<HTMLHeadingElement>(null);
  const [attachment, setAttachment] = useState<{
    item: MaintenanceRow;
    trigger: HTMLButtonElement;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState<MaintenanceRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const deletingRef = useRef(false);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);

  const canAdd = useMemo(() => title.trim().length > 0, [title]);
  const invoiceDraftId = invoiceDraft?.id;

  const openItems = useMemo(
    () =>
      items
        .filter((item) => !item.completed_at)
        .sort((a, b) => {
          const aStatus = getStatus(a) as Exclude<MaintenanceDisplayStatus, "completed">;
          const bStatus = getStatus(b) as Exclude<MaintenanceDisplayStatus, "completed">;
          const rankDifference = urgencyRank[aStatus] - urgencyRank[bStatus];

          if (rankDifference !== 0) return rankDifference;
          if (a.due_date && b.due_date) return a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id);
          return b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id);
        }),
    [items],
  );

  const completedItems = useMemo(
    () =>
      items
        .filter((item) => item.completed_at)
        .sort((a, b) => {
          const aCompleted = a.completed_at ?? a.created_at;
          const bCompleted = b.completed_at ?? b.created_at;
          return bCompleted.localeCompare(aCompleted) || a.id.localeCompare(b.id);
        }),
    [items],
  );

  async function loadAll(garageId = vehicle?.garage_id) {
    if (!garageId) throw new Error("Garage unavailable.");
    const { data: vData, error: vErr } = await supabase
      .from("vehicles")
      .select("id, garage_id, nickname, year, make, model")
      .eq("garage_id", garageId)
      .eq("id", vehicleId)
      .single();

    if (vErr) {
      setMaintenanceError(true);
      throw vErr;
    }
    setVehicle(vData as VehicleRow);
    if (!vehicle) {
      const { data: isOwner } = await supabase.rpc("is_garage_owner", { p_garage_id: vData.garage_id });
      setOwnedGarageId(isOwner === true ? vData.garage_id : null);
    }

    try {
      const maintenance = await loadVehicleMaintenance({ vehicle_id: vehicleId, garage_id: vData.garage_id });
      setItems(maintenance);
      setMaintenanceError(false);
      return { vehicle: vData as VehicleRow, maintenance };
    } catch (error) {
      setMaintenanceError(true);
      throw error;
    }
  }

  async function openLinkedDocument(document: LinkedMaintenanceDocument) {
    const pendingWindow = window.open("", "_blank");
    if (pendingWindow) pendingWindow.opener = null;

    const { data, error } = await createVehicleDocumentSignedUrl(
      document.storagePath,
      document.filename,
    );

    if (error || !data?.signedUrl) {
      pendingWindow?.close();
      alert(error?.message ?? "Could not create a secure document link.");
    } else if (pendingWindow) {
      pendingWindow.location.replace(data.signedUrl);
    } else {
      window.location.assign(data.signedUrl);
    }
  }

  const documentsByItem = useMemo(() => {
    const result = new Map<string, LinkedMaintenanceDocument[]>();
    const documents = new Map(documentData.documents.map(doc => [doc.id, doc]));
    for (const link of documentData.links) {
      const doc = documents.get(link.document_id);
      if (!doc) continue;
      const list = result.get(link.maintenance_item_id) ?? [];
      list.push({ id: doc.id, filename: doc.filename, storagePath: doc.storage_path });
      result.set(link.maintenance_item_id, list);
    }
    return result;
  }, [documentData.documents, documentData.links]);

  function getLinkedDocuments(itemId: string) {
    return documentsByItem.get(itemId) ?? [];
  }

  function writeInvoiceDraft(
    mode: "complete" | "edit", draft: ServiceDraft, fields: InvoiceDraftField[],
    dateIsDefault: boolean,
  ) {
    const completing = mode === "complete";
    const setDate = completing ? setCompleteDate : setEditCompletionDate;
    const setMileage = completing ? setCompleteMileage : setEditServiceMileage;
    const setProvider = completing ? setCompleteProvider : setEditServiceProvider;
    const setSelf = completing ? setCompleteSelfPerformed : setEditSelfPerformed;
    const setCost = completing ? setCompleteServiceCost : setEditServiceCost;
    if (fields.includes("date")) {
      setDate(draft.date);
      if (completing) setCompleteDateIsDefault(dateIsDefault);
    }
    if (fields.includes("mileage")) setMileage(draft.mileage);
    if (fields.includes("performer")) {
      setProvider(draft.provider);
      setSelf(draft.selfPerformed);
    }
    if (fields.includes("cost")) setCost(draft.cost);
  }

  function applyInvoiceToDraft(
    mode: "complete" | "edit", previous: ServiceDraft, details: ServiceDetails, source: InvoiceSource, shared: boolean,
  ) {
    const fields = Object.keys(details) as InvoiceDraftField[];
    setInvoiceUndo({
      previous, fields, evidence: invoiceEvidence,
      dateIsDefault: completeDateIsDefault,
    });
    writeInvoiceDraft(mode, {
      date: details.date ?? previous.date,
      mileage: details.mileage === undefined ? previous.mileage : String(details.mileage),
      provider: details.performer ? details.performer.provider ?? "" : previous.provider,
      selfPerformed: details.performer?.selfPerformed ?? previous.selfPerformed,
      cost: details.cost === undefined ? previous.cost : details.cost?.toFixed(2) ?? "",
    }, fields, false);
    setInvoiceEvidence((current) => {
      const next = { ...current };
      for (const field of fields) {
        next[field] = {
          document_id: source.review.document_id, reviewed_at: source.review.reviewed_at,
          requiresUnsharedInvoice: field === "cost" && !shared,
        };
      }
      return next;
    });
    setInvoiceNotice("Invoice details added. You can edit them before saving.");
    if (mode === "complete") setCompleteError(null);
    else setEditError(null);
  }

  function undoInvoiceAutofill(mode: "complete" | "edit") {
    if (!invoiceUndo) return;
    const { previous, fields, evidence, dateIsDefault } = invoiceUndo;
    writeInvoiceDraft(mode, previous, fields, dateIsDefault);
    setInvoiceEvidence((current) => {
      const next = { ...current };
      for (const field of fields) {
        const prior = evidence[field];
        if (prior) next[field] = prior;
        else delete next[field];
      }
      return next;
    });
    setInvoiceUndo(null);
    setInvoiceNotice("Invoice autofill undone. Later edits were kept.");
    setInvoiceConflict(false);
    if (mode === "complete") setCompleteError(null);
    else setEditError(null);
  }

  function clearInvoiceEvidence(field: InvoiceDraftField) {
    setInvoiceEvidence((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    // A later manual edit takes precedence over the autofill snapshot.
    setInvoiceUndo((current) => {
      if (!current?.fields.includes(field)) return current;
      const fields = current.fields.filter((name) => name !== field);
      return fields.length ? { ...current, fields } : null;
    });
  }

  async function verifyDraftSources(item: MaintenanceRow, showError: (message: string | null) => void) {
    const sources = Object.values(invoiceEvidence);
    const error = await checkInvoiceEvidence(item, sources);
    setInvoiceConflict(!!error);
    if (!error) return true;
    showError(error);
    await documentData.loadDocuments();
    return false;
  }

  function maintenanceInvoiceAssistance(item: MaintenanceRow | null, mode: "complete" | "edit") {
    if (!item || (mode === "edit" && !item.completed_at)) return {};
    const linked = getLinkedDocuments(item.id);
    const sources = linked.flatMap((document) => {
      const review = documentData.reviewsByDocumentId[document.id];
      if (review?.document_type !== "repair_invoice") return [];
      const linkedIds = new Set(documentData.links.filter((link) => link.document_id === document.id).map((link) => link.maintenance_item_id));
      return [{
        filename: document.filename, review,
        linkedItems: items.filter((record) => linkedIds.has(record.id)),
      }];
    });
    const completing = mode === "complete";
    const busy = completing ? isCompleting : isSavingEdit;
    const source = sources.length === 1 ? sources[0] : sources.find((record) => record.review.document_id === selectedInvoiceId);
    const shared = !!source && documentData.links.some((link) =>
      link.document_id === source.review.document_id && link.maintenance_item_id !== item.id);
    const draft: ServiceDraft = {
      date: completing ? completeDate : editCompletionDate,
      mileage: completing ? completeMileage : editServiceMileage,
      provider: completing ? completeProvider : editServiceProvider,
      selfPerformed: completing ? completeSelfPerformed : editSelfPerformed,
      cost: completing ? completeServiceCost : editServiceCost,
    };
    const onApply = (details: ServiceDetails) => { if (source) applyInvoiceToDraft(mode, draft, details, source, shared); };
    return {
      summary: (
        <>
          <MaintenanceInvoiceSummary sources={sources} selected={source} onSelect={setSelectedInvoiceId}
            linked={linked.length > 0} loading={documentData.isLoading} error={documentData.loadError}
            busy={busy} shared={shared} dateIsDefault={completing && completeDateIsDefault}
            savedValuesUnchanged={!completing && !!item.completed_at && !invoiceUndo
              && draft.date === completedAtToLocalDateInput(item.completed_at)
              && draft.mileage === (item.service_mileage?.toString() ?? "")
              && draft.provider === (item.service_provider ?? "")
              && draft.selfPerformed === item.self_performed
              && draft.cost === (item.service_cost?.toFixed(2) ?? "")}
            current={draft} onApply={onApply} />
          <InvoiceAutofillFeedback message={invoiceNotice} canUndo={!!invoiceUndo} busy={busy}
            onUndo={() => undoInvoiceAutofill(mode)} />
        </>
      ),
      costAction: source && shared && !documentData.loadError ? (
        <SharedMaintenanceInvoiceCost source={source} targetId={item.id} current={draft.cost} busy={busy} onApply={onApply} />
      ) : null,
    };
  }

  function confirmManualInvoiceValues() {
    if (!window.confirm("Confirm that you have reviewed the current form values and want to keep them as manual entries.")) return;
    setInvoiceEvidence({});
    setInvoiceUndo(null);
    setInvoiceNotice("");
    setInvoiceConflict(false);
    setCompleteError(null);
    setEditError(null);
  }

  useEffect(() => {
    (async () => {
      try {
        const setup = await resolveAuthenticatedGarage();
        if (!setup) {
          router.replace("/login");
          return;
        }
        setUserId(setup.userId);
        setDisplayName(setup.displayName);

        await loadAll(setup.garageId);
      } catch {
        setMaintenanceError(true);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId]);

  useEffect(() => {
    if (!showAddItem) return;

    const focusTimer = window.setTimeout(() => {
      if (invoiceDraftId) {
        document.getElementById("add-maintenance-panel")?.scrollIntoView({ block: "start" });
      }
      addTitleInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(focusTimer);
  }, [showAddItem, invoiceDraftId]);

  const closeEdit = useCallback((restoreFocus = true) => {
    setEditingItem(null);
    setSelectedInvoiceId("");
    setInvoiceEvidence({});
    setInvoiceUndo(null);
    setInvoiceNotice("");
    setInvoiceConflict(false);
    setEditTitle("");
    setEditDueDate("");
    setEditCompletionDate("");
    setOriginalEditCompletionDate("");
    setEditServiceMileage("");
    setEditServiceProvider("");
    setEditSelfPerformed(false);
    setEditNotes("");
    setEditError(null);

    if (restoreFocus) {
      window.requestAnimationFrame(() => editTriggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    if (!editingItem) return;

    const dialog = editTitleInputRef.current?.closest("dialog");
    if (dialog && !dialog.open) dialog.showModal();
    editTitleInputRef.current?.focus();
  }, [editingItem]);

  const closeCompletion = useCallback((restoreFocus = true) => {
    setCompletingItem(null);
    setSelectedInvoiceId("");
    setInvoiceEvidence({});
    setInvoiceUndo(null);
    setInvoiceNotice("");
    setInvoiceConflict(false);
    setCompleteDate("");
    setCompleteMileage("");
    setCompleteProvider("");
    setCompleteSelfPerformed(false);
    setCompleteError(null);
    setIsCompleting(false);

    if (restoreFocus) {
      window.requestAnimationFrame(() => completeTriggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    if (!completingItem) return;

    const dialog = completeHeadingRef.current?.closest("dialog");
    if (dialog && !dialog.open) dialog.showModal();
    completeHeadingRef.current?.focus();
  }, [completingItem]);

  async function checkServiceReading(
    completedAt: string | null, miles: number | null,
    report: (message: string) => void, original?: MaintenanceRow,
  ) {
    if (!completedAt || miles === null) return true;
    if (original?.completed_at === completedAt && original.service_mileage === miles) return true;
    if (!userId || !vehicle || vehicle.id !== vehicleId) return false;
    return confirmServiceMileage({ garage_id: vehicle.garage_id, vehicle_id: vehicle.id },
      userId, completedAt, miles, report, original?.id);
  }

  async function addItem() {
    if (!vehicle || vehicle.id !== vehicleId || !userId || addingRef.current) return;
    if (uncertainInvoiceSave) {
      await submitInvoice(uncertainInvoiceSave, true);
      return;
    }
    if (!canAdd || invoiceNeedsReview) return;

    setAddAnnouncement("");
    setAddError(null);

    const parsedMileage = parseServiceMileage(serviceMileage);
    if (addMode === "completed" && parsedMileage.error) {
      setAddError(parsedMileage.error);
      return;
    }

    const parsedCost = parseServiceCost(serviceCost);
    if (addMode === "completed" && parsedCost.error) {
      setAddError(parsedCost.error);
      return;
    }

    const completedAt = addMode === "completed"
      ? dateOnlyToNoonUtc(completionDate)
      : null;
    const normalizedServiceProvider = addMode === "completed" && !selfPerformed
      ? serviceProvider.trim() || null
      : null;

    if (addMode === "completed" && (!completedAt || completionDate > getLocalDateInputValue())) {
      setAddError("Choose a valid completion date.");
      return;
    }

    const payload = {
      garage_id: vehicle.garage_id,
      vehicle_id: vehicle.id,
      title: title.trim(),
      due_date: addMode === "open" ? dueDate.trim() || null : null,
      completed_at: completedAt,
      service_cost: addMode === "completed" ? parsedCost.value : null,
      service_mileage: addMode === "completed" ? parsedMileage.value : null,
      service_provider: normalizedServiceProvider,
      self_performed: addMode === "completed" ? selfPerformed : false,
      notes: notes.trim() || null,
      created_by: userId,
    };

    if (invoiceDraft) {
      const { source, id } = invoiceDraft;
      if (source.linkedItems.length && (!confirmAdditionalRecord || (payload.service_cost !== null && !confirmSharedCost))) {
        setAddError("Confirm the additional record and any cost you entered for this service.");
        return;
      }
      await submitInvoice({
        p_maintenance_id: id,
        p_garage_id: payload.garage_id,
        p_vehicle_id: payload.vehicle_id,
        p_document_id: source.review.document_id,
        p_reviewed_at: source.review.reviewed_at,
        p_expected_link_costs: invoiceLinkCosts(source),
        p_title: payload.title,
        p_completed_on: completionDate,
        p_service_mileage: payload.service_mileage,
        p_service_cost: payload.service_cost,
        p_service_provider: payload.service_provider,
        p_self_performed: payload.self_performed,
        p_notes: payload.notes,
        p_confirm_additional_record: confirmAdditionalRecord,
        p_confirm_shared_cost: confirmSharedCost,
      });
      return;
    }

    addingRef.current = true;
    setIsAdding(true);
    try {
      if (!await checkServiceReading(completedAt, payload.service_mileage, setAddError)) return;
      const { error } = await supabase.from("maintenance_items").insert(payload);
      if (error) {
        setAddError(error.message);
        return;
      }

      try {
        await loadAll();
        setAddAnnouncement("Maintenance item added.");
      } catch {
        alert("Maintenance item added. Reload the page to refresh the list.");
      }
      closeAddPanel();
    } catch {
      setAddError("Could not confirm the save. Reload the page to check the list before trying again.");
    } finally {
      addingRef.current = false;
      setIsAdding(false);
    }
  }

  async function submitInvoice(request: InvoiceCreationRequest, retry = false) {
    addingRef.current = true;
    setIsAdding(true);
    setAddAnnouncement("");
    setAddError(null);
    const uncertain = () => {
      setUncertainInvoiceSave(request);
      setAddError("Could not confirm the save. Retry the same save to check for a record before creating one.");
    };
    try {
      if (retry) {
        const { data, error } = await supabase.auth.getSession();
        if (error || data.session?.user.id !== userId) {
          setAddError("Sign in with the same account to verify this save.");
          return;
        }
      }
      if (!retry && !await checkServiceReading(dateOnlyToNoonUtc(request.p_completed_on),
        request.p_service_mileage, setAddError)) return;
      const { data, error, status } = await createMaintenanceFromInvoice(request);
      if (error?.code === "55P03") {
        setAddError("Maintenance or invoice links are busy. Try again in a moment.");
        return;
      }
      if (status === 0 || status >= 500 || (!error && (data?.length !== 1
        || data[0].maintenance_item_id !== request.p_maintenance_id || typeof data[0].created !== "boolean"))) {
        uncertain();
        return;
      }
      if (error) {
        if (retry) {
          setAddError("This save could not be verified. Check the maintenance list and invoice links before starting another record.");
        } else if (error.code === "P0001" && /^(Saved repair invoice unavailable|Invoice review changed|Invoice links or costs changed)/.test(error.message)) {
          setInvoiceNeedsReview(true);
          setAddError("The saved invoice or its links changed. Review the latest invoice before saving.");
        } else {
          setAddError(error.code === "42501"
            ? "Your account no longer has permission to create maintenance for this invoice."
            : error.code === "22023"
              ? "Check the completion date, mileage, cost, and performer before retrying."
              : "Could not create maintenance from this invoice. Check the invoice and try again.");
        }
        return;
      }
      const created = data?.[0]?.created;
      const results = await Promise.allSettled([loadAll(), documentData.loadDocuments()]);
      const refreshed = results.every((result) => result.status === "fulfilled" && result.value);
      const message = created ? "Maintenance created and invoice linked." : "Previous save confirmed. The invoice was already linked.";
      setAddAnnouncement(refreshed ? message : message + " Reload the page to update the lists.");
      closeAddPanel(false);
      window.requestAnimationFrame(() => document.getElementById("maintenance-add-result")?.focus());
    } catch {
      uncertain();
    } finally {
      addingRef.current = false;
      setIsAdding(false);
    }
  }

  useEffect(() => {
    const dialog = deleteDialogRef.current;
    if (deletingItem && dialog && !dialog.open) dialog.showModal();
  }, [deletingItem]);

  function openDelete(item: MaintenanceRow, trigger: HTMLButtonElement) {
    deleteTriggerRef.current = trigger;
    setDeleteError(null);
    setDeletingItem(item);
  }

  function closeDelete(focusAddAction = false) {
    setDeletingItem(null);
    window.requestAnimationFrame(() => {
      (focusAddAction ? addTriggerRef.current : deleteTriggerRef.current)?.focus();
    });
  }

  async function deleteItem() {
    if (!deletingItem || !vehicle || ownedGarageId !== vehicle.garage_id || deletingRef.current) return;

    const itemId = deletingItem.id;
    deletingRef.current = true;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const { data, error } = await supabase
        .from("maintenance_items")
        .delete()
        .eq("id", itemId)
        .eq("vehicle_id", vehicle.id)
        .eq("garage_id", vehicle.garage_id)
        .select("id")
        .maybeSingle();

      if (error || data?.id !== itemId) {
        setDeleteError(error?.message ?? "This item could not be deleted. Check your garage permissions or reload the page.");
        return;
      }

      setItems((current) => current.filter((item) => item.id !== itemId));
      closeDelete(true);
      setAddAnnouncement("Maintenance item deleted.");
      try {
        await Promise.all([loadAll(), documentData.loadDocuments()]);
      } catch {
        alert("Maintenance item deleted. Reload the page to refresh the rest of the list.");
      }
    } catch {
      setDeleteError("Could not confirm deletion. Reload the page to verify the item before trying again.");
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  }

  function openCompletion(item: MaintenanceRow, trigger: HTMLButtonElement) {
    completeTriggerRef.current = trigger;
    setCompleteError(null);
    setCompletingItem(item);
    setCompleteDate(getLocalDateInputValue());
    setCompleteDateIsDefault(true);
    setCompleteMileage(item.service_mileage?.toString() ?? "");
    setCompleteServiceCost(item.service_cost?.toFixed(2) ?? "");
    setCompleteProvider(item.self_performed ? "" : item.service_provider ?? "");
    setCompleteSelfPerformed(item.self_performed);
  }

  async function markCompleted() {
    if (!completingItem || maintenanceSaveRef.current) return;

    setCompleteError(null);
    const completedAt = dateOnlyToNoonUtc(completeDate);
    if (!completedAt) {
      setCompleteError("Choose a valid completion date.");
      return;
    }

    const parsedMileage = parseServiceMileage(completeMileage);
    if (parsedMileage.error) {
      setCompleteError(parsedMileage.error);
      return;
    }

    const parsedCost = parseServiceCost(completeServiceCost);
    if (parsedCost.error) {
      setCompleteError(parsedCost.error);
      return;
    }

    const normalizedServiceProvider = completeSelfPerformed
      ? null
      : completeProvider.trim() || null;

    maintenanceSaveRef.current = true;
    setIsCompleting(true);
    try {
      if (!await checkServiceReading(completedAt, parsedMileage.value, setCompleteError, completingItem)) return;
      if (!(await verifyDraftSources(completingItem, setCompleteError))) return;
      const result = await saveMaintenanceDetails(completingItem, {
        completed_at: completedAt,
        service_cost: parsedCost.value,
        service_mileage: parsedMileage.value,
        service_provider: normalizedServiceProvider,
        self_performed: completeSelfPerformed,
      });
      if (!result.data) {
        setCompleteError(result.error);
        return;
      }
      const updatedItem = result.data;
      setItems((current) => current.map((item) => item.id === updatedItem.id ? updatedItem : item));
      closeCompletion(false);
      window.requestAnimationFrame(() => maintenanceHistoryHeadingRef.current?.focus());
    } catch {
      setCompleteError("The save could not be confirmed. Check the record before retrying.");
    } finally {
      maintenanceSaveRef.current = false;
      setIsCompleting(false);
    }
  }

  async function reopen(id: string) {
    const { error } = await supabase
      .from("maintenance_items")
      .update({ completed_at: null })
      .eq("id", id);

    if (error) {
      alert(error.message);
      return;
    }

    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, completed_at: null } : item)));
    setAddAnnouncement("Maintenance reopened. Find it in Overview.");
  }

  function openEdit(item: MaintenanceRow, trigger: HTMLButtonElement) {
    editTriggerRef.current = trigger;
    setEditError(null);
    setEditingItem(item);
    setEditTitle(item.title);
    setEditDueDate(item.due_date ?? "");
    const displayedCompletionDate = item.completed_at
      ? completedAtToLocalDateInput(item.completed_at)
      : "";
    setEditCompletionDate(displayedCompletionDate);
    setOriginalEditCompletionDate(displayedCompletionDate);
    setEditServiceMileage(item.service_mileage?.toString() ?? "");
    setEditServiceCost(item.service_cost?.toFixed(2) ?? "");
    setEditServiceProvider(item.self_performed ? "" : item.service_provider ?? "");
    setEditSelfPerformed(item.self_performed);
    setEditNotes(item.notes ?? "");
  }

  async function saveEdit() {
    if (!editingItem || maintenanceSaveRef.current) return;

    const nextTitle = editTitle.trim();
    if (!nextTitle) {
      setEditError("Title is required.");
      return;
    }

    setEditError(null);
    const parsedMileage = parseServiceMileage(editServiceMileage);
    if (editingItem.completed_at && parsedMileage.error) {
      setEditError(parsedMileage.error);
      setIsSavingEdit(false);
      return;
    }

    const parsedCost = parseServiceCost(editServiceCost);
    if (editingItem.completed_at && parsedCost.error) {
      setEditError(parsedCost.error);
      setIsSavingEdit(false);
      return;
    }

    let nextCompletedAt = editingItem.completed_at;
    if (editingItem.completed_at) {
      if (!editCompletionDate) {
        setEditError("Completion date is required for completed maintenance.");
        setIsSavingEdit(false);
        return;
      }

      if (editCompletionDate !== originalEditCompletionDate) {
        nextCompletedAt = dateOnlyToNoonUtc(editCompletionDate);
        if (!nextCompletedAt) {
          setEditError("Choose a valid completion date.");
          setIsSavingEdit(false);
          return;
        }
      }
    }

    const normalizedProvider = editSelfPerformed ? null : editServiceProvider.trim() || null;
    const nextDueDate = editDueDate || null;
    const nextNotes = editNotes.trim() || null;
    const performerChanged = normalizedProvider !== editingItem.service_provider || editSelfPerformed !== editingItem.self_performed;
    const payload = {
      ...(nextTitle !== editingItem.title ? { title: nextTitle } : {}),
      ...(nextDueDate !== editingItem.due_date ? { due_date: nextDueDate } : {}),
      ...(nextNotes !== editingItem.notes ? { notes: nextNotes } : {}),
      ...(editingItem.completed_at && nextCompletedAt !== editingItem.completed_at ? { completed_at: nextCompletedAt } : {}),
      ...(editingItem.completed_at && parsedMileage.value !== editingItem.service_mileage ? { service_mileage: parsedMileage.value } : {}),
      ...(editingItem.completed_at && parsedCost.value !== editingItem.service_cost ? { service_cost: parsedCost.value } : {}),
      ...(performerChanged
        ? { service_provider: normalizedProvider, self_performed: editSelfPerformed } : {}),
    };

    maintenanceSaveRef.current = true;
    setIsSavingEdit(true);
    try {
      if (!await checkServiceReading(nextCompletedAt, parsedMileage.value, setEditError, editingItem)) return;
      if (!(await verifyDraftSources(editingItem, setEditError))) return;
      if (Object.keys(payload).length) {
        const result = await saveMaintenanceDetails(editingItem, payload);
        if (!result.data) {
          setEditError(result.error);
          return;
        }
        const updatedItem = result.data;
        setItems((current) => current.map((item) => item.id === updatedItem.id ? updatedItem : item));
      }
      closeEdit();
    } catch {
      setEditError("The save could not be confirmed. Check the record before retrying.");
    } finally {
      maintenanceSaveRef.current = false;
      setIsSavingEdit(false);
    }
  }

  function submitAddItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void addItem();
  }

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveEdit();
  }

  function resetAddForm() {
    setInvoiceDraft(null);
    setInvoiceNeedsReview(false);
    setInvoiceRefreshed(false);
    setConfirmAdditionalRecord(false);
    setConfirmSharedCost(false);
    setUncertainInvoiceSave(null);
    setTitle("");
    setAddMode("open");
    setDueDate("");
    setCompletionDate(getLocalDateInputValue());
    setServiceMileage("");
    setServiceCost("");
    setServiceProvider("");
    setSelfPerformed(false);
    setNotes("");
    setAddError(null);
  }

  function closeAddPanel(restoreFocus = true) {
    const trigger = invoiceTriggerRef.current;
    invoiceTriggerRef.current = null;
    setShowAddItem(false);
    resetAddForm();
    if (restoreFocus) {
      window.requestAnimationFrame(() => {
        (trigger?.isConnected && trigger.getClientRects().length && !trigger.disabled ? trigger : addTriggerRef.current)?.focus();
      });
    }
  }

  function cancelAddPanel() {
    if (addingRef.current) return;
    if (uncertainInvoiceSave && !window.confirm("Close this draft? Check the maintenance list and invoice links before creating another record.")) return;
    closeAddPanel();
  }

  function toggleAddPanel() {
    if (showAddItem) {
      cancelAddPanel();
      return;
    }

    resetAddForm();
    setShowAddItem(true);
  }

  function openInvoiceDraft(source: InvoiceSource, trigger: HTMLButtonElement) {
    if (addingRef.current) return;
    if (uncertainInvoiceSave) {
      document.getElementById("add-maintenance-panel")?.scrollIntoView({ block: "start" });
      return;
    }
    if (showAddItem && !window.confirm("Replace the current maintenance draft with details from this invoice?")) return;
    const defaults = invoiceCreationDefaults(source);
    const id = createUuidV4();
    resetAddForm();
    setAddAnnouncement("");
    invoiceTriggerRef.current = trigger;
    setInvoiceDraft({ id, source });
    setConfirmAdditionalRecord(source.linkedItems.length > 0);
    setAddMode("completed");
    setTitle(defaults.title);
    setCompletionDate(defaults.date);
    setServiceMileage(defaults.mileage);
    setServiceCost(defaults.cost);
    setServiceProvider(defaults.provider);
    setNotes(defaults.notes);
    setShowAddItem(true);
  }

  async function refreshInvoiceDraft() {
    if (!invoiceDraft || addingRef.current) return;
    addingRef.current = true;
    setIsAdding(true);
    setAddError(null);
    try {
      const [{ maintenance }, snapshot] = await Promise.all([loadAll(), documentData.loadDocuments()]);
      if (!snapshot) throw new Error("Missing document snapshot");
      const id = invoiceDraft.source.review.document_id;
      const document = snapshot.documents.find((doc) => doc.id === id);
      const review = snapshot.reviewsByDocumentId[id];
      if (!document || review?.document_type !== "repair_invoice") {
        setAddError("The saved repair invoice is no longer available. Your draft is still here.");
        return;
      }
      const ids = new Set(snapshot.links.filter((link) => link.document_id === id).map((link) => link.maintenance_item_id));
      const linkedItems = maintenance.filter((item) => ids.has(item.id));
      if (linkedItems.length !== ids.size) throw new Error("Incomplete link snapshot");
      setInvoiceDraft({ ...invoiceDraft, source: { filename: document.filename, review, linkedItems } });
      setConfirmAdditionalRecord(false);
      setConfirmSharedCost(false);
      setInvoiceRefreshed(true);
      setInvoiceNeedsReview(false);
      window.requestAnimationFrame(() => document.getElementById("latest-invoice-details")?.focus());
    } catch {
      setAddError("Could not refresh the invoice. Try again. Your draft has been kept.");
    } finally {
      addingRef.current = false;
      setIsAdding(false);
    }
  }

  if (loading) {
    return (
      <AppShell contentWidth="narrow">
        <p>Loading…</p>
      </AppShell>
    );
  }

  if (maintenanceError && !vehicle) {
    return <AppShell contentWidth="narrow"><p role="alert">Vehicle data could not be loaded.</p>
      <Button onClick={() => window.location.reload()}>Retry</Button></AppShell>;
  }

  if (!vehicle) {
    return (
      <AppShell authenticated displayName={displayName} contentWidth="narrow">
        <PageHeader
          title="Vehicle not found"
        />
        <p>Vehicle not found.</p>
      </AppShell>
    );
  }

  function switchVehicle(id: string) {
    const documents = libraryRef.current?.switchState();
    if (uncertainInvoiceSave) {
      window.alert("Retry the uncertain invoice save or explicitly close that draft before switching vehicles.");
      return;
    }
    if (addingRef.current || maintenanceSaveRef.current || deletingRef.current || documents === "busy") {
      window.alert("Wait for the current operation to finish before switching vehicles.");
      return;
    }
    if ((showAddItem || documents === "draft") &&
      !window.confirm("Switch vehicles and discard unfinished forms, document choices and selected files?")) return;
    router.push("/vehicle/" + id);
  }

  const itemIds = new Set(items.map(item => item.id));
  const missingLinks = documentData.links.some(link => !itemIds.has(link.maintenance_item_id));
  const awaitingReview = documentData.documents.filter((doc) => !documentData.reviewsByDocumentId[doc.id]);
  function revealMaintenance(item: Pick<MaintenanceRow, "id" | "completed_at">) {
    if (item.completed_at) {
      const position = completedItems.findIndex(record => record.id === item.id);
      setHistoryStart(Math.max(0, Math.floor(position / 50) * 50));
    }
    setView(item.completed_at ? "History" : "Overview");
    requestAnimationFrame(() => {
      const row = document.getElementById("maintenance-" + item.id);
      if (row?.getAttribute("aria-expanded") === "false") row.click();
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    });
  }

  function changeHistoryPage(offset: number) {
    setHistoryStart(offset);
    requestAnimationFrame(() => {
      historyPanel.current?.focus({ preventScroll: true });
      historyPanel.current?.scrollIntoView({ block: "start" });
    });
  }

  const start = historyStart < completedItems.length ? historyStart : 0;
  const serviceGroups = new Map<string, MaintenanceRow[]>();
  if (view === "History") {
    for (const item of completedItems.slice(start, start + 50)) {
      const year = completedAtToLocalDateInput(item.completed_at ?? item.created_at).slice(0, 4);
      const group = serviceGroups.get(year);
      if (group) group.push(item);
      else serviceGroups.set(year, [item]);
    }
  } else if (view === "Overview") {
    serviceGroups.set("recent", completedItems.slice(0, 3));
  }

  const completedList = Array.from(serviceGroups, ([group, services]) => (
    <div className={styles.historyGroup} key={group}>
      {view === "History" && <h2 className={styles.year}>{group}</h2>}
      <ul className={styles.itemList}>
        {services.map((item) => (
          <li key={item.id}>
            <MaintenanceItemCard
              itemId={item.id}
              title={item.title}
              status="completed"
              dueDate={item.due_date}
              completedAt={item.completed_at}
              serviceMileage={item.service_mileage}
              serviceCost={item.service_cost}
              serviceProvider={item.service_provider}
              selfPerformed={item.self_performed}
              notes={item.notes}
              linkedDocuments={getLinkedDocuments(item.id)}
              onOpenLinkedDocument={(document) => void openLinkedDocument(document)}
              onAttach={(trigger) => setAttachment({ item, trigger })}
              onEdit={(trigger) => openEdit(item, trigger)}
              onDelete={ownedGarageId === vehicle.garage_id ? (trigger) => openDelete(item, trigger) : undefined}
              onReopen={() => void reopen(item.id)}
            />
          </li>
        ))}
      </ul>
    </div>
  ));

  const editInvoice = maintenanceInvoiceAssistance(editingItem, "edit");
  const completionInvoice = maintenanceInvoiceAssistance(completingItem, "complete");
  const invoiceSource = invoiceDraft?.source;
  const latestInvoice = invoiceRefreshed && invoiceSource ? getInvoiceValues(invoiceSource.review) : null;
  const sharedInvoice = !!invoiceSource?.linkedItems.length;

  return (
    <AppShell authenticated displayName={displayName} contentWidth="narrow">
      <VehicleHeader vehicle={vehicle} onSwitch={switchVehicle} />

      {(maintenanceError || missingLinks) && <p role="alert">Maintenance or links may be incomplete. Refresh before continuing.{" "}
        <Button onClick={() => void Promise.allSettled([loadAll(), documentData.loadDocuments()])}>Retry</Button>
      </p>}
      {view !== "Documents" && documentData.isLoading && <p role="status">Loading documents and links...</p>}
      {view !== "Documents" && documentData.loadError && <p role="alert">Document links and review counts are unavailable.{" "}
        <Button onClick={() => void documentData.loadDocuments()}>Retry documents</Button>
      </p>}
      <div role="tablist" aria-label="Vehicle views" className={styles.tabs}>
        {views.map((name, index) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={"tab-" + name}
            aria-controls={"panel-" + name}
            aria-selected={view === name}
            tabIndex={view === name ? 0 : -1}
            onClick={() => setView(name)}
            onKeyDown={(event) => {
              const next = {
                ArrowLeft: (index + views.length - 1) % views.length,
                ArrowRight: (index + 1) % views.length,
                Home: 0,
                End: views.length - 1,
              }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              goToView(views[next]);
            }}
          >
            {name}
          </button>
        ))}
      </div>

      <div className={styles.sharedActions}>
        <Button ref={addTriggerRef} variant="primary" aria-expanded={showAddItem}
          aria-controls={showAddItem ? "add-maintenance-panel" : undefined}
          disabled={isAdding} onClick={toggleAddPanel}>
          {showAddItem ? "Close form" : "Add maintenance"}
        </Button>
        <Button onClick={(event) => {
          setView("Documents");
          libraryRef.current?.openUpload(event.currentTarget);
        }}>
          Upload document
        </Button>
      </div>
      <div>
        <p id="maintenance-add-result" className={addAnnouncement ? styles.panelDescription : styles.srOnly}
          role="status" tabIndex={addAnnouncement ? -1 : undefined}>
          {addAnnouncement}
        </p>

        {showAddItem ? (
          <Card id="add-maintenance-panel" tone="subtle" padding="lg" className={styles.addPanel}>
            <h3 className={styles.panelTitle}>{invoiceSource ? "Create completed maintenance" : "Add maintenance item"}</h3>
            <p className={styles.panelDescription}>
              {invoiceSource ? <>From <strong>{invoiceSource.filename}</strong>. The original invoice will be linked.</>
                : "Plan future work or record maintenance that is already complete."}
            </p>
            {latestInvoice ? (
              <div className={styles.panelDescription} id="latest-invoice-details" tabIndex={-1}>
                <strong>Latest saved invoice. Review it before saving. Your form values were kept.</strong>
                <div>{[
                  latestInvoice.date && formatInvoiceDate(latestInvoice.date),
                  latestInvoice.mileage !== null && `${latestInvoice.mileage.toLocaleString()} mi`,
                  latestInvoice.provider,
                  latestInvoice.total !== null && serviceCostFormat.format(latestInvoice.total),
                ].filter(Boolean).join(" · ") || "No saved date, mileage, provider, or total."}</div>
                {invoiceSource?.review.completed_work.length ? (
                  <ul>{invoiceSource.review.completed_work.map((entry, i) => <li key={i}>{entry}</li>)}</ul>
                ) : null}
              </div>
            ) : null}
            {invoiceDraft && sharedInvoice ? (
              <SharedInvoiceCostWarning source={invoiceDraft.source} targetId={invoiceDraft.id} joining
                summary="This invoice already has linked maintenance. Check the recorded costs." />
            ) : null}

            <form onSubmit={submitAddItem}>
              <fieldset className={styles.addFields} disabled={isAdding || !!uncertainInvoiceSave}>
                {!invoiceSource ? <fieldset className={styles.modeFieldset}>
                  <legend className={styles.modeLegend}>Maintenance status</legend>
                  <div className={styles.modeOptions}>
                    <label className={styles.modeChoice}>
                      <input
                        type="radio"
                        name="add-maintenance-mode"
                        value="open"
                        checked={addMode === "open"}
                        onChange={() => {
                          setAddMode("open");
                          setAddError(null);
                        }}
                        className={styles.modeInput}
                      />
                      <span className={styles.modeChoiceText}>Open</span>
                    </label>
                    <label className={styles.modeChoice}>
                      <input
                        type="radio"
                        name="add-maintenance-mode"
                        value="completed"
                        checked={addMode === "completed"}
                        onChange={() => {
                          setAddMode("completed");
                          setCompletionDate((current) => current || getLocalDateInputValue());
                          setAddError(null);
                        }}
                        className={styles.modeInput}
                      />
                      <span className={styles.modeChoiceText}>Already completed</span>
                    </label>
                  </div>
                </fieldset> : null}

                <div className={styles.formGrid}>
                  <label className={styles.label}>
                    Title
                    <input
                      ref={addTitleInputRef}
                      required
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder="Oil change, brake fluid, inspection…"
                      className={styles.input}
                    />
                  </label>

                  {addMode === "open" ? (
                    <label className={styles.label}>
                      Due date <span className={styles.optional}>(optional)</span>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(event) => setDueDate(event.target.value)}
                        className={styles.input}
                      />
                    </label>
                  ) : (
                    <>
                      <label className={styles.label}>
                        Completion date
                        <input
                          required
                          type="date"
                          value={completionDate}
                          max={getLocalDateInputValue()}
                          onChange={(event) => setCompletionDate(event.target.value)}
                          className={styles.input}
                        />
                      </label>

                      <label className={styles.label}>
                        Service mileage <span className={styles.optional}>(optional)</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          max={MAX_POSTGRES_INTEGER}
                          step="1"
                          value={serviceMileage}
                          onChange={(event) => setServiceMileage(event.target.value)}
                          className={styles.input}
                        />
                      </label>

                      <ServiceCostField
                        value={serviceCost}
                        onChange={(value) => { setServiceCost(value); setConfirmSharedCost(false); }}
                        disabled={isAdding}
                      />
                      {sharedInvoice && serviceCost.trim() ? (
                        <label className={styles.selfPerformedChoice}>
                          <input type="checkbox" checked={confirmSharedCost}
                            onChange={(event) => setConfirmSharedCost(event.target.checked)} required />
                          This amount applies to this service.
                        </label>
                      ) : null}

                      <PerformerFields
                        provider={serviceProvider}
                        selfPerformed={selfPerformed}
                        onProviderChange={setServiceProvider}
                        onSelfPerformedChange={setSelfPerformed}
                      />
                    </>
                  )}

                  <label className={`${styles.label} ${styles.fieldFull}`}>
                    Notes <span className={styles.optional}>(optional)</span>
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      placeholder="Parts used, torque specs, or anything worth remembering"
                      className={styles.textarea}
                    />
                  </label>
                </div>
                {sharedInvoice && invoiceRefreshed ? (
                  <label className={styles.selfPerformedChoice}>
                    <input type="checkbox" checked={confirmAdditionalRecord}
                      onChange={(event) => setConfirmAdditionalRecord(event.target.checked)} required />
                    Create another maintenance record from this invoice.
                  </label>
                ) : null}
              </fieldset>

              {addError ? (
                <p role="alert" className={styles.formError}>
                  {addError}
                </p>
              ) : null}

              <div className={styles.formActions}>
                <Button variant="ghost" onClick={cancelAddPanel} disabled={isAdding}>
                  Cancel
                </Button>
                {invoiceNeedsReview ? (
                  <Button variant="primary" onClick={() => void refreshInvoiceDraft()} disabled={isAdding}>
                    {isAdding ? "Refreshing…" : "Review latest invoice"}
                  </Button>
                ) : (
                  <Button type="submit" variant="primary" disabled={isAdding || (!canAdd && !uncertainInvoiceSave)}>
                    {isAdding ? "Saving…" : uncertainInvoiceSave ? "Retry same save"
                      : invoiceSource ? "Create maintenance & link" : "Add maintenance item"}
                  </Button>
                )}
              </div>
            </form>
          </Card>
        ) : null}
      </div>

      <div id="panel-Overview" role="tabpanel" aria-labelledby="tab-Overview"
        hidden={view !== "Overview"} tabIndex={0}>
        {userId && vehicle.id === vehicleId && (
          <MileageSection key={vehicle.id + userId} vehicle={vehicle} userId={userId}
            owner={ownedGarageId === vehicle.garage_id} services={items} incomplete={maintenanceError}
            refresh={loadAll} reveal={revealMaintenance} />
        )}
        {!documentData.loadError && awaitingReview.length > 0 && (
          <button type="button" className={styles.reviewLink} onClick={() => {
            setView("Documents");
            libraryRef.current?.showUnreviewed();
          }}>
            {awaitingReview.length} {awaitingReview.length === 1 ? "document" : "documents"} awaiting review
            <span aria-hidden="true">&rarr;</span>
          </button>
        )}
        <div className={styles.sectionHeading}>
          <h2 className={styles.sectionTitle}>Open maintenance</h2>
          <StatusBadge tone="neutral">{openItems.length}</StatusBadge>
        </div>
        {maintenanceError && !items.length ? null : openItems.length === 0 ? (
          <Card tone="subtle" className={styles.emptyState}>
            <p className={styles.emptyTitle}>All caught up</p>
            <p className={styles.emptyCopy}>No open maintenance for this vehicle.</p>
          </Card>
        ) : (
          <ul className={styles.itemList}>
            {openItems.map((item) => (
              <li key={item.id}>
                <MaintenanceItemCard
                  itemId={item.id}
                  title={item.title}
                  status={getStatus(item)}
                  dueDate={item.due_date}
                  completedAt={item.completed_at}
                  serviceMileage={item.service_mileage}
                  serviceCost={item.service_cost}
                  serviceProvider={item.service_provider}
                  selfPerformed={item.self_performed}
                  notes={item.notes}
                  linkedDocuments={getLinkedDocuments(item.id)}
                  onOpenLinkedDocument={(document) => void openLinkedDocument(document)}
                  onAttach={(trigger) => setAttachment({ item, trigger })}
                  onEdit={(trigger) => openEdit(item, trigger)}
                  onDelete={ownedGarageId === vehicle.garage_id ? (trigger) => openDelete(item, trigger) : undefined}
                  onMarkCompleted={(trigger) => openCompletion(item, trigger)}
                />
              </li>
            ))}
          </ul>
        )}
        {completedItems.length > 0 && (
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle} ref={maintenanceHistoryHeadingRef} tabIndex={-1}>Recent service</h2>
              <Button size="sm" variant="ghost" onClick={() => { setHistoryStart(0); goToView("History"); }}>View all history</Button>
            </div>
            {view === "Overview" && completedList}
          </section>
        )}
      </div>

      <div id="panel-History" ref={historyPanel} role="tabpanel" aria-labelledby="tab-History" hidden={view !== "History"} tabIndex={0}>
        {maintenanceError && !items.length ? null : completedItems.length === 0 ? (
          <Card tone="subtle" className={styles.emptyState}>
            <p className={styles.emptyTitle}>No maintenance history yet</p>
          </Card>
        ) : view === "History" && completedList}
        {completedItems.length > 50 && (
          <nav aria-label="History pages" className={styles.formActions}>
            <Button disabled={!start} onClick={() => changeHistoryPage(start - 50)}>Newer services</Button>
            <span role="status">{start + 1} to {Math.min(start + 50, completedItems.length)} of {completedItems.length}</span>
            <Button disabled={start + 50 >= completedItems.length}
              onClick={() => changeHistoryPage(start + 50)}>Older services</Button>
          </nav>
        )}
      </div>

      {/* Keep the upload, analysis and review drafts mounted across view changes. */}
      <div id="panel-Documents" inert={maintenanceError || missingLinks} role="tabpanel" aria-labelledby="tab-Documents" hidden={view !== "Documents"} tabIndex={0}>
        {userId ? (
          <VehicleDocumentsSection
            libraryRef={libraryRef}
            garageId={vehicle.garage_id}
            vehicleId={vehicle.id}
            currentUserId={userId}
            maintenanceItems={items}
            documentData={documentData}
            isGarageOwner={ownedGarageId === vehicle.garage_id}
            onMaintenanceDataChange={async () => { await loadAll(); }}
            onRevealMaintenance={revealMaintenance}
            onCreateMaintenance={openInvoiceDraft}
          />
        ) : null}
      </div>

      {attachment && userId && attachment.item.vehicle_id === vehicle.id && (
        <AttachDocumentDialog item={attachment.item} userId={userId} data={documentData}
          onClose={(message) => {
            setAttachment(null);
            if (message) setAddAnnouncement(message);
            requestAnimationFrame(() => attachment.trigger.focus());
          }} />
      )}

      {deletingItem ? (
        <dialog
          ref={deleteDialogRef}
          className={styles.dialog}
          aria-labelledby="delete-maintenance-title"
          aria-describedby="delete-maintenance-item delete-maintenance-description"
          onCancel={(event) => {
            event.preventDefault();
            if (!deletingRef.current) closeDelete();
          }}
        >
          <Card tone="elevated" padding="lg">
            <h2 id="delete-maintenance-title" className={styles.dialogTitle}>Delete maintenance item?</h2>
            <p id="delete-maintenance-item" className={styles.dialogDescription}>{deletingItem.title}</p>
            <p id="delete-maintenance-description" className={styles.dialogDescription}>
              This permanently removes the maintenance record. Any linked documents will remain available in the vehicle&apos;s Documents section.
            </p>
            <form
              className={styles.dialogForm}
              onSubmit={(event) => {
                event.preventDefault();
                void deleteItem();
              }}
            >
              {deleteError ? <p role="alert" className={styles.dialogError}>{deleteError}</p> : null}
              <div className={styles.formActions}>
                <Button variant="ghost" disabled={isDeleting} onClick={() => closeDelete()}>
                  Cancel
                </Button>
                <Button type="submit" variant="danger" disabled={isDeleting}>
                  {isDeleting ? "Deleting…" : "Delete maintenance"}
                </Button>
              </div>
            </form>
          </Card>
        </dialog>
      ) : null}

      {editingItem ? (
        <dialog
          className={styles.dialog}
          aria-labelledby="edit-maintenance-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!maintenanceSaveRef.current) closeEdit();
          }}
        >
          <Card tone="elevated" padding="lg">
            <h2 id="edit-maintenance-title" className={styles.dialogTitle}>
              {editingItem.completed_at ? "Edit maintenance" : "Edit planned maintenance"}
            </h2>

            <form onSubmit={submitEdit} className={styles.dialogForm}>
              <label className={styles.label}>
                Title
                <input
                  ref={editTitleInputRef}
                  value={editTitle}
                  disabled={isSavingEdit}
                  onChange={(event) => setEditTitle(event.target.value)}
                  className={styles.input}
                />
              </label>

              {editInvoice.summary}
              <label className={styles.label}>
                Due date <span className={styles.optional}>(optional)</span>
                <input
                  type="date"
                  value={editDueDate}
                  disabled={isSavingEdit}
                  onChange={(event) => setEditDueDate(event.target.value)}
                  className={styles.input}
                />
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  className={styles.clearDateButton}
                  disabled={isSavingEdit}
                  onClick={() => setEditDueDate("")}
                >
                  Clear due date · Unscheduled
                </Button>
              </label>

              {editingItem.completed_at ? (
                <div className={styles.formGrid}>
                  <label className={styles.label}>
                    Completion date
                    <input
                      required
                      type="date"
                      value={editCompletionDate}
                      disabled={isSavingEdit}
                      max={getLocalDateInputValue()}
                      onChange={(event) => {
                        clearInvoiceEvidence("date");
                        setEditCompletionDate(event.target.value);
                      }}
                      className={styles.input}
                    />
                  </label>

                  <label className={styles.label}>
                    Service mileage <span className={styles.optional}>(optional)</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max={MAX_POSTGRES_INTEGER}
                      step="1"
                      value={editServiceMileage}
                      disabled={isSavingEdit}
                      onChange={(event) => {
                        clearInvoiceEvidence("mileage");
                        setEditServiceMileage(event.target.value);
                      }}
                      className={styles.input}
                    />
                  </label>

                  <div>
                    <ServiceCostField value={editServiceCost} disabled={isSavingEdit}
                      onChange={(value) => {
                        clearInvoiceEvidence("cost");
                        setEditServiceCost(value);
                      }} />
                    {editInvoice.costAction}
                  </div>
                </div>
              ) : null}

              <PerformerFields provider={editServiceProvider} selfPerformed={editSelfPerformed}
                disabled={isSavingEdit}
                onProviderChange={(value) => {
                  clearInvoiceEvidence("performer");
                  setEditServiceProvider(value);
                }}
                onSelfPerformedChange={(value) => {
                  clearInvoiceEvidence("performer");
                  setEditSelfPerformed(value);
                }} />

              <label className={styles.label}>
                Notes <span className={styles.optional}>(optional)</span>
                <textarea
                  value={editNotes}
                  disabled={isSavingEdit}
                  onChange={(event) => setEditNotes(event.target.value)}
                  className={styles.textarea}
                />
              </label>

              {editError ? (
                <p role="alert" className={styles.dialogError}>
                  {editError}
                </p>
              ) : null}
              {invoiceConflict ? (
                <Button size="sm" variant="ghost" disabled={isSavingEdit} onClick={confirmManualInvoiceValues}>
                  Use current values as manual entries
                </Button>
              ) : null}

              <div className={styles.formActions}>
                <Button type="button" variant="ghost" disabled={isSavingEdit} onClick={() => closeEdit()}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={isSavingEdit}>
                  {isSavingEdit ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          </Card>
        </dialog>
      ) : null}

      {completingItem ? (
        <dialog
          className={styles.dialog}
          aria-labelledby="complete-maintenance-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!maintenanceSaveRef.current) closeCompletion();
          }}
        >
          <Card tone="elevated" padding="lg">
            <h2 id="complete-maintenance-title" className={styles.dialogTitle} ref={completeHeadingRef} tabIndex={-1}>
              Mark maintenance done
            </h2>
            <p className={styles.dialogDescription}>{completingItem.title}</p>

            <form
              className={styles.dialogForm}
              onSubmit={(event) => {
                event.preventDefault();
                void markCompleted();
              }}
            >
              {completionInvoice.summary}
              <label className={styles.label}>
                Completion date
                <input
                  required
                  type="date"
                  value={completeDate}
                  disabled={isCompleting}
                  max={getLocalDateInputValue()}
                  onChange={(event) => {
                    clearInvoiceEvidence("date");
                    setCompleteDateIsDefault(false);
                    setCompleteDate(event.target.value);
                  }}
                  className={styles.input}
                />
              </label>

              <label className={styles.label}>
                Service mileage <span className={styles.optional}>(optional)</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max={MAX_POSTGRES_INTEGER}
                  step="1"
                  value={completeMileage}
                  disabled={isCompleting}
                  onChange={(event) => {
                    clearInvoiceEvidence("mileage");
                    setCompleteMileage(event.target.value);
                  }}
                  className={styles.input}
                />
              </label>

              <div>
                <ServiceCostField value={completeServiceCost} disabled={isCompleting}
                  onChange={(value) => {
                    clearInvoiceEvidence("cost");
                    setCompleteServiceCost(value);
                  }} />
                {completionInvoice.costAction}
              </div>

              <PerformerFields
                provider={completeProvider}
                selfPerformed={completeSelfPerformed}
                disabled={isCompleting}
                onProviderChange={(value) => {
                  clearInvoiceEvidence("performer");
                  setCompleteProvider(value);
                }}
                onSelfPerformedChange={(value) => {
                  clearInvoiceEvidence("performer");
                  setCompleteSelfPerformed(value);
                }}
              />

              {completeError ? (
                <p role="alert" className={styles.dialogError}>
                  {completeError}
                </p>
              ) : null}
              {invoiceConflict ? (
                <Button size="sm" variant="ghost" disabled={isCompleting} onClick={confirmManualInvoiceValues}>
                  Use current values as manual entries
                </Button>
              ) : null}

              <div className={styles.formActions}>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isCompleting}
                  onClick={() => closeCompletion()}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={isCompleting}>
                  {isCompleting ? "Saving…" : "Mark done"}
                </Button>
              </div>
            </form>
          </Card>
        </dialog>
      ) : null}
    </AppShell>
  );
}
