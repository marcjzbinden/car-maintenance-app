"use client";

import {
  type FormEvent,
  type Ref,
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, Card } from "@/components/ui";
import type { Tables, TablesInsert } from "@/lib/database.types";
import {
  analysisDocumentTypes,
  isAnalyzableDocumentMimeType,
  isDocumentAnalysisResult,
  type DocumentAnalysisResult,
  type DocumentReviewDraft,
  type DocumentReviewValues,
} from "@/lib/documentAnalysis";
import { supabase } from "@/lib/supabaseClient";
import type { InvoiceSource, MaintenanceInvoiceItem } from "@/lib/maintenanceInvoiceDetails";
import type { useVehicleDocuments } from "@/lib/useVehicleDocuments";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { DocumentUploadForm, documentTypeOptions, type DocumentType } from "./DocumentUploadForm";
import { createVehicleDocumentSignedUrl } from "@/lib/vehicleDocumentAccess";
import {
  DocumentAnalysisProposal,
  DocumentReviewForm,
  SavedDocumentReview,
} from "./DocumentAnalysisReview";
import { DocumentMaintenanceLinks } from "./DocumentMaintenanceLinks";
import styles from "./VehicleDocumentsSection.module.css";

type VehicleDocument = Tables<"vehicle_documents">;
type VehicleDocumentReview = Tables<"vehicle_document_reviews">;
type VehicleDocumentReviewInsert = TablesInsert<"vehicle_document_reviews">;
type ReviewWritePayload = Omit<
  VehicleDocumentReviewInsert,
  "reviewed_at" | "reviewed_by"
>;
export type DocumentLibraryHandle = {
  switchState: () => "busy" | "draft" | "idle";
  openUpload: (trigger: HTMLButtonElement) => void;
  showUnreviewed: () => void;
};

type VehicleDocumentsSectionProps = {
  libraryRef: Ref<DocumentLibraryHandle>;
  garageId: string;
  vehicleId: string;
  currentUserId: string;
  maintenanceItems: MaintenanceInvoiceItem[];
  documentData: ReturnType<typeof useVehicleDocuments>;
  isGarageOwner: boolean;
  onMaintenanceDataChange: () => Promise<void>;
  onRevealMaintenance: (item: MaintenanceInvoiceItem) => void;
  onCreateMaintenance: (source: InvoiceSource, trigger: HTMLButtonElement) => void;
};

const BUCKET_NAME = "vehicle-documents";
const documentTypeLabels: Record<DocumentType, string> = {
  repair_invoice: "Repair invoice",
  registration: "Registration",
  inspection: "Inspection",
  insurance: "Insurance",
  other: "Other",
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

function formatTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function getFriendlyDocumentType(value: string | null) {
  if (!value) return null;
  return documentTypeLabels[value as DocumentType] ?? value;
}

function matchesSearch(doc: VehicleDocument, review: VehicleDocumentReview | undefined, query: string) {
  if (!query) return true;
  const fields = [
    doc.filename, getFriendlyDocumentType(review?.document_type ?? doc.document_type),
    review?.document_date ?? doc.document_date, review?.expiration_date, review?.provider,
    review?.mileage, review?.mileage?.toLocaleString(), review?.total_cost, review?.total_cost?.toFixed(2),
    ...(review?.completed_work ?? []), ...(review?.recommendations ?? []),
  ];
  return fields.some((field) => field?.toString().toLowerCase().includes(query));
}

function createReviewDraft(
  values: DocumentReviewValues | VehicleDocumentReview,
): DocumentReviewDraft {
  return {
    document_type: values.document_type as DocumentType,
    document_date: values.document_date ?? "",
    expiration_date: values.expiration_date ?? "",
    mileage: values.mileage === null ? "" : String(values.mileage),
    provider: values.provider ?? "",
    total_cost: values.total_cost === null ? "" : values.total_cost.toFixed(2),
    completed_work: [...values.completed_work],
    recommendations: [...values.recommendations],
  };
}

function normalizeReviewDraft(
  documentId: string,
  draft: DocumentReviewDraft,
): { payload: ReviewWritePayload; error: null } | { payload: null; error: string } {
  if (!draft.document_type) return { payload: null, error: "Choose a document type." };
  const mileageText = draft.mileage.trim();
  const totalCostText = draft.total_cost.trim();

  if (mileageText && !/^\d+$/.test(mileageText)) {
    return { payload: null, error: "Mileage must be a nonnegative whole number." };
  }

  const mileage = mileageText ? Number(mileageText) : null;
  if (
    mileage !== null &&
    (!Number.isSafeInteger(mileage) || mileage < 0 || mileage > 2147483647)
  ) {
    return { payload: null, error: "Mileage is outside the supported range." };
  }

  if (totalCostText && !/^\d+(?:\.\d{1,2})?$/.test(totalCostText)) {
    return {
      payload: null,
      error: "Total cost must be a nonnegative amount with no more than two decimals.",
    };
  }

  const totalCost = totalCostText ? Number(totalCostText) : null;
  if (
    totalCost !== null &&
    (!Number.isFinite(totalCost) || totalCost < 0 || totalCost > 9999999999.99)
  ) {
    return { payload: null, error: "Total cost is outside the supported range." };
  }

  const cleanItems = (items: string[]) =>
    items.map((item) => item.trim()).filter((item) => item.length > 0);

  return {
    payload: {
      document_id: documentId,
      document_type: draft.document_type,
      document_date: draft.document_date || null,
      expiration_date: draft.expiration_date || null,
      mileage,
      provider: draft.provider.trim() || null,
      total_cost: totalCost,
      completed_work: cleanItems(draft.completed_work),
      recommendations: cleanItems(draft.recommendations),
    },
    error: null,
  };
}

export function VehicleDocumentsSection({
  libraryRef,
  garageId,
  vehicleId,
  currentUserId,
  maintenanceItems,
  documentData,
  isGarageOwner,
  onMaintenanceDataChange,
  onRevealMaintenance,
  onCreateMaintenance,
}: VehicleDocumentsSectionProps) {
  const { documents, reviewsByDocumentId, links: maintenanceDocumentLinks,
    loadDocuments, removeDocument, storeReview, isLoading, loadError } = documentData;
  const [limit, setLimit] = useState(50);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  // Keep previously opened panels mounted, including link choices and review drafts.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const statusRef = useRef<HTMLSelectElement>(null);
  const query = search.trim().toLowerCase();
  const filtered = Boolean(query || typeFilter || statusFilter);
  const matching = new Set(documents.filter((doc) => {
    const review = reviewsByDocumentId[doc.id];
    const type = review?.document_type ?? doc.document_type ?? "unspecified";
    return (!typeFilter || type === typeFilter)
      && (!statusFilter || (statusFilter === "reviewed") === Boolean(review))
      && matchesSearch(doc, review, query);
  }).map((doc) => doc.id));

  const visible = new Set(Array.from(matching).slice(0, limit));

  function resetFilters() {
    setLimit(50);
    setSearch("");
    setTypeFilter("");
    setStatusFilter("");
  }

  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  const [showUpload, setShowUpload] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const library = useRef<HTMLElement>(null);
  const [openingDocumentId, setOpeningDocumentId] = useState<string | null>(null);
  const [downloadingDocumentId, setDownloadingDocumentId] = useState<string | null>(null);
  const [deletingDocumentId, setDeletingDocumentId] = useState<string | null>(null);
  const [analyzingDocumentId, setAnalyzingDocumentId] = useState<string | null>(null);
  const [analysisByDocumentId, setAnalysisByDocumentId] = useState<
    Record<string, DocumentAnalysisResult>
  >({});
  const [analysisErrorByDocumentId, setAnalysisErrorByDocumentId] = useState<
    Record<string, string>
  >({});
  const [draftByDocumentId, setDraftByDocumentId] = useState<
    Record<string, DocumentReviewDraft>
  >({});
  const [draftOriginByDocumentId, setDraftOriginByDocumentId] = useState<
    Record<string, "ai" | "saved" | "manual">
  >({});
  const draftRevisionByDocumentId = useRef(new Map<string, string | null>());
  const activeAnalysis = useRef<{ documentId: string; keepSeparate: boolean } | null>(null);
  const savingReviewRef = useRef(false);
  const [draftEvidenceByDocumentId, setDraftEvidenceByDocumentId] = useState<
    Record<string, string | null>
  >({});
  const [savingReviewDocumentId, setSavingReviewDocumentId] = useState<string | null>(
    null,
  );
  const [reviewErrorByDocumentId, setReviewErrorByDocumentId] = useState<
    Record<string, string>
  >({});

  const uploadTriggerRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!showUpload) return;

    const focusTimer = window.setTimeout(() => fileInputRef.current?.focus(), 0);
    return () => window.clearTimeout(focusTimer);
  }, [showUpload]);

  function closeUploadPanel() {
    setShowUpload(false);
    window.requestAnimationFrame(() => uploadTriggerRef.current?.focus());
  }

  useImperativeHandle(libraryRef, () => ({
    switchState() {
      // Collapsed or filtered records can still have active link forms.
      if (uploadBusy || savingReviewDocumentId || analyzingDocumentId || deletingDocumentId ||
        library.current?.querySelector('[data-link-state="busy"]')) return "busy" as const;
      if (showUpload || Object.keys(draftByDocumentId).length || Object.keys(analysisByDocumentId).length ||
        library.current?.querySelector('[data-link-state="draft"]')) return "draft" as const;
      return "idle" as const;
    },
    showUnreviewed() {
      setSearch("");
      setTypeFilter("");
      setLimit(50);
      setStatusFilter("needs-review");
      requestAnimationFrame(() => statusRef.current?.focus());
    },
    openUpload(trigger) {
      uploadTriggerRef.current = trigger;
      if (showUpload) {
        requestAnimationFrame(() => fileInputRef.current?.focus());
      } else {
        setActionError(null);
        setShowUpload(true);
      }
    },
  }), [showUpload, uploadBusy, savingReviewDocumentId, analyzingDocumentId, deletingDocumentId,
    draftByDocumentId, analysisByDocumentId]);

  async function openDocument(document: VehicleDocument, download: boolean) {
    const pendingWindow = window.open("", "_blank");
    if (pendingWindow) pendingWindow.opener = null;

    setActionError(null);
    if (download) {
      setDownloadingDocumentId(document.id);
    } else {
      setOpeningDocumentId(document.id);
    }

    const { data, error } = await createVehicleDocumentSignedUrl(
      document.storage_path,
      document.filename,
      download,
    );

    if (error || !data?.signedUrl) {
      pendingWindow?.close();
      setActionError(error?.message ?? "Could not create a secure document link.");
    } else if (pendingWindow) {
      pendingWindow.location.replace(data.signedUrl);
    } else {
      window.location.assign(data.signedUrl);
    }

    setOpeningDocumentId(null);
    setDownloadingDocumentId(null);
  }

  async function deleteDocument(document: VehicleDocument) {
    const confirmed = window.confirm(
      `Delete “${document.filename}”? This permanently removes the original file.`,
    );
    if (!confirmed) return;

    setDeletingDocumentId(document.id);
    setActionError(null);
    setAnnouncement("");

    const { error: storageError } = await supabase.storage
      .from(BUCKET_NAME)
      .remove([document.storage_path]);

    if (storageError) {
      setActionError(`The file was not deleted. ${storageError.message}`);
      setDeletingDocumentId(null);
      return;
    }

    const { data: removedMetadata, error: metadataError } = await supabase
      .from("vehicle_documents")
      .delete()
      .eq("id", document.id)
      .eq("garage_id", garageId)
      .eq("vehicle_id", vehicleId)
      .select("id")
      .maybeSingle();

    if (metadataError || !removedMetadata) {
      setActionError(
        "The original file was removed, but its document record could not be deleted. Please retry or contact the garage owner.",
      );
      setDeletingDocumentId(null);
      return;
    }

    removeDocument(document.id);
    setAnalysisByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setAnalysisErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setDraftByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setDraftOriginByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setDraftEvidenceByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setReviewErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setDeletingDocumentId(null);
    setAnnouncement(`${document.filename} deleted.`);
    try {
      await onMaintenanceDataChange();
    } catch {
      setActionError(
        "The document was deleted, but linked maintenance could not be refreshed. Reload the page to update it.",
      );
    }
    window.requestAnimationFrame(() => headingRef.current?.focus());
  }

  function setReviewDraft(
    documentId: string,
    draft: DocumentReviewDraft,
    origin: "ai" | "saved" | "manual",
    evidence: string | null = null,
    revision: string | null = null,
  ) {
    draftRevisionByDocumentId.current.set(documentId, revision);
    if (activeAnalysis.current?.documentId === documentId) activeAnalysis.current.keepSeparate = true;
    setDraftByDocumentId((current) => ({ ...current, [documentId]: draft }));
    setDraftOriginByDocumentId((current) => ({
      ...current,
      [documentId]: origin,
    }));
    setDraftEvidenceByDocumentId((current) => ({
      ...current,
      [documentId]: evidence,
    }));
    setReviewErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
  }

  function clearReviewDraft(documentId: string) {
    draftRevisionByDocumentId.current.delete(documentId);
    setDraftByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
    setDraftOriginByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
    setDraftEvidenceByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
    setReviewErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
  }

  function editSavedReview(review: VehicleDocumentReview) {
    setReviewDraft(review.document_id, createReviewDraft(review), "saved", null, review.reviewed_at);
  }

  function enterDetailsManually(document: VehicleDocument) {
    if (reviewsByDocumentId[document.id] || draftRevisionByDocumentId.current.has(document.id)) return;
    const documentType = analysisDocumentTypes.find((type) => type === document.document_type);
    setReviewDraft(document.id, {
      document_type: documentType ?? "",
      document_date: document.document_date ?? "",
      expiration_date: "",
      mileage: "",
      provider: "",
      total_cost: "",
      completed_work: [],
      recommendations: [],
    }, "manual");
    window.requestAnimationFrame(() => {
      window.document.getElementById("review-form-" + document.id)?.querySelector("select")?.focus();
    });
  }

  function applyProposalAsDraft(
    documentId: string,
    analysis: DocumentAnalysisResult,
  ) {
    if (savingReviewRef.current) return;
    if (
      draftByDocumentId[documentId] &&
      !window.confirm("Replace your current unsaved review edits with this AI proposal?")
    ) {
      return;
    }

    setReviewDraft(
      documentId,
      createReviewDraft(analysis),
      "ai",
      analysis.document_date_evidence,
      draftRevisionByDocumentId.current.has(documentId)
        ? draftRevisionByDocumentId.current.get(documentId)
        : reviewsByDocumentId[documentId]?.reviewed_at,
    );
  }

  function discardProposal(documentId: string) {
    setAnalysisByDocumentId((current) => {
      const next = { ...current };
      delete next[documentId];
      return next;
    });
  }

  async function saveReview(
    document: VehicleDocument,
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    if (savingReviewRef.current) return;

    const draft = draftByDocumentId[document.id];
    if (!draft) return;

    const normalized = normalizeReviewDraft(document.id, draft);
    if (normalized.error) {
      setReviewErrorByDocumentId((current) => ({
        ...current,
        [document.id]: normalized.error,
      }));
      return;
    }

    savingReviewRef.current = true;
    setSavingReviewDocumentId(document.id);
    setReviewErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });
    setAnnouncement("");

    const revision = draftRevisionByDocumentId.current.get(document.id);
    try {
      const reviews = supabase.from("vehicle_document_reviews");
      const mutation = revision
        ? reviews.update(normalized.payload).eq("document_id", document.id).eq("reviewed_at", revision)
        : reviews.insert(normalized.payload);
      const { data: savedReview, error } = await mutation.select("*").maybeSingle();

      const conflict = error?.code === "23505" || (!!revision && !error && !savedReview);
      if (conflict || error || !savedReview) {
        const refreshed = conflict ? await loadDocuments() : false;
        const message = conflict
          ? refreshed && refreshed.reviewsByDocumentId[document.id]
            ? "A saved review has changed. Your draft is still here. Compare it with the saved review, then cancel and reopen Edit details to make changes."
            : "The saved review changed or is unavailable. Your draft is still here. Reload before editing again."
          : error?.message ?? "The review was not saved. Check your access and retry.";
        setReviewErrorByDocumentId((current) => ({ ...current, [document.id]: message }));
        return;
      }

      storeReview(savedReview);
      clearReviewDraft(document.id);
      discardProposal(document.id);
      setAnnouncement(`${document.filename} review saved.`);
    } catch {
      setReviewErrorByDocumentId((current) => ({
        ...current,
        [document.id]: "Could not confirm the save. Your draft is still here. Check the saved review before retrying.",
      }));
    } finally {
      savingReviewRef.current = false;
      setSavingReviewDocumentId(null);
    }
  }

  async function analyzeDocument(document: VehicleDocument) {
    if (activeAnalysis.current) return;

    if (!isAnalyzableDocumentMimeType(document.mime_type)) {
      setAnalysisErrorByDocumentId((current) => ({
        ...current,
        [document.id]:
          "AI analysis currently supports PDF, JPEG, PNG, and WebP documents. HEIC and HEIF analysis is not available yet.",
      }));
      return;
    }

    const request = {
      documentId: document.id,
      keepSeparate: !!reviewsByDocumentId[document.id] || draftRevisionByDocumentId.current.has(document.id),
    };
    activeAnalysis.current = request;
    setAnalyzingDocumentId(document.id);
    setAnalysisErrorByDocumentId((current) => {
      const next = { ...current };
      delete next[document.id];
      return next;
    });

    const { data: sessionData, error: sessionError } =
      await supabase.auth.getSession();
    if (sessionError || !sessionData.session?.access_token) {
      setAnalysisErrorByDocumentId((current) => ({
        ...current,
        [document.id]: "Your session is no longer valid. Sign in again.",
      }));
      activeAnalysis.current = null;
      setAnalyzingDocumentId(null);
      return;
    }

    try {
      const response = await fetch("/api/documents/analyze", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${sessionData.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ documentId: document.id }),
      });
      const result: unknown = await response.json();

      if (
        !response.ok ||
        typeof result !== "object" ||
        result === null ||
        !("analysis" in result) ||
        !isDocumentAnalysisResult(result.analysis)
      ) {
        const message =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "AI analysis failed. Please try again.";
        throw new Error(message);
      }

      const analysis = result.analysis;
      if (!request.keepSeparate) {
        setAnalysisByDocumentId((current) => {
          const next = { ...current };
          delete next[document.id];
          return next;
        });
        setReviewDraft(
          document.id,
          createReviewDraft(analysis),
          "ai",
          analysis.document_date_evidence,
        );
      } else {
        setAnalysisByDocumentId((current) => ({
          ...current,
          [document.id]: analysis,
        }));
      }
      setAnnouncement(`${document.filename} analyzed. Review the extracted proposal.`);
    } catch (error: unknown) {
      setAnalysisErrorByDocumentId((current) => ({
        ...current,
        [document.id]:
          error instanceof Error
            ? error.message
            : "AI analysis failed. Please try again.",
      }));
    } finally {
      activeAnalysis.current = null;
      setAnalyzingDocumentId(null);
    }
  }

  return (
    <section ref={library} className={styles.section} aria-labelledby="vehicle-documents-heading">
      <h2 ref={headingRef} id="vehicle-documents-heading" className={styles.srOnly} tabIndex={-1}>
        Documents
      </h2>

      <span className={styles.srOnly} role="status" aria-live="polite">
        {announcement}
      </span>

      {showUpload ? (
        <Card
          id="add-vehicle-document-panel"
          tone="subtle"
          padding="lg"
          className={styles.uploadPanel}
        >
          <h3 className={styles.panelTitle}>Upload document</h3>
          <p className={styles.panelDescription}>
            Upload one PDF or image up to 15 MB. The original file is stored privately.
          </p>

          <DocumentUploadForm
            garageId={garageId}
            vehicleId={vehicleId}
            currentUserId={currentUserId}
            fileInputRef={fileInputRef}
            submitLabel="Upload document"
            onBusy={setUploadBusy}
            onCancel={closeUploadPanel}
            onUploaded={async ({ filename }) => {
              resetFilters();
              const loaded = await loadDocuments();
              closeUploadPanel();
              if (!loaded) setActionError("Uploaded. Reload to refresh the library.");
              setAnnouncement(filename + " uploaded.");
            }}
          />
        </Card>
      ) : null}

      {!showUpload && actionError ? (
        <p role="alert" className={styles.errorMessage}>
          {actionError}
        </p>
      ) : null}

      {isLoading ? (
        <Card tone="subtle" className={styles.emptyState}>
          <p className={styles.emptyTitle}>Loading documents…</p>
        </Card>
      ) : loadError ? (
        <Card tone="subtle" className={styles.emptyState}>
          <p className={styles.emptyTitle}>Documents could not be loaded</p>
          <p className={styles.emptyCopy}>{loadError}</p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              void loadDocuments();
            }}
          >
            Retry
          </Button>
        </Card>
      ) : null}
      {!documents.length && !loadError && !isLoading && (
        <Card tone="subtle" className={styles.emptyState}>
          <p className={styles.emptyTitle}>No documents yet</p>
          <p className={styles.emptyCopy}>
            Store repair invoices, registrations, inspections, insurance documents, and other
            vehicle records here.
          </p>
        </Card>
      )}
      {documents.length > 0 && (
        <div hidden={!!loadError}>
          <div className={styles.filters} role="search" aria-label="Vehicle documents">
            <label className={styles.label}>
              Search documents
              <input type="search" className={styles.input} value={search}
                placeholder="Filename or review details" onChange={(event) => setSearch(event.target.value)} />
            </label>
            <label className={styles.label}>
              Document type
              <select className={styles.input} value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                <option value="">All types</option>
                {documentTypeOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                <option value="unspecified">Unspecified</option>
              </select>
            </label>
            <label className={styles.label}>
              Review status
              <select ref={statusRef} className={styles.input} value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">All reviews</option>
                <option value="needs-review">Needs review</option>
                <option value="reviewed">Reviewed</option>
              </select>
            </label>
          </div>
          {filtered && (
            <div className={styles.results}>
              <span role="status">{matching.size ? matching.size + " of " + documents.length : "No matching documents"}</span>
              <Button size="sm" variant="ghost" onClick={() => {
                resetFilters();
                statusRef.current?.focus();
              }}>Clear filters</Button>
            </div>
          )}
          <ul className={styles.documentList} hidden={!matching.size}>
            {documents.map((document) => {
              if (!visible.has(document.id) && expanded[document.id] === undefined) return null;
              const savedReview = reviewsByDocumentId[document.id];
              const friendlyType = getFriendlyDocumentType(
                savedReview?.document_type ?? document.document_type,
              );
              const displayDocumentDate = savedReview?.document_date ?? document.document_date;
              const canDelete = document.uploaded_by === currentUserId || isGarageOwner;
              const isOpening = openingDocumentId === document.id;
              const isDownloading = downloadingDocumentId === document.id;
              const isDeleting = deletingDocumentId === document.id;
              const isAnalyzing = analyzingDocumentId === document.id;
              const analysis = analysisByDocumentId[document.id];
              const analysisError = analysisErrorByDocumentId[document.id];
              const reviewDraft = draftByDocumentId[document.id];
              const reviewError = reviewErrorByDocumentId[document.id];
              const isSavingReview = savingReviewDocumentId === document.id;
              const isAiDraft = draftOriginByDocumentId[document.id] === "ai";
              const draftEvidence = draftEvidenceByDocumentId[document.id] ?? null;

              return (
                <li key={document.id} hidden={!visible.has(document.id)}>
                  <div className={styles.documentMainRow}>
                    <button type="button" className={styles.disclosure}
                      aria-expanded={!!expanded[document.id]} aria-controls={"document-details-" + document.id}
                      onClick={() => {
                          setExpanded((current) => ({ ...current, [document.id]: !current[document.id] }));
                      }}>
                      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                        <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.8" />
                      </svg>
                      <span className={styles.documentDetails}>
                        <span className={styles.filename}>{document.filename}</span>
                        <span className={styles.documentMeta}>
                          <span>{friendlyType ?? "Unspecified"}</span>
                          <span>{displayDocumentDate ? formatDateOnly(displayDocumentDate)
                            : "Uploaded " + formatTimestamp(document.created_at)}</span>
                          <span className={savedReview ? undefined : styles.needsReview}>
                            {savedReview ? "Reviewed" : "Needs review"}
                          </span>
                          {isAnalyzing ? "Analyzing" : reviewDraft ? "Draft" : analysis ? "New proposal" : null}
                        </span>
                      </span>
                    </button>
                    <Button
                      size="sm"
                      variant="secondary"
                      aria-label={"Open file " + document.filename}
                      disabled={isOpening || isDownloading || isDeleting || isAnalyzing}
                      onClick={() => void openDocument(document, false)}
                    >
                      {isOpening ? "Opening…" : "Open file"}
                    </Button>
                    <ActionMenu label={"More actions for " + document.filename}
                      disabled={isOpening || isDownloading || isDeleting || isAnalyzing}
                      actions={[
                        savedReview && {
                          label: "Edit details",
                          run: () => {
                            setExpanded((current) => ({ ...current, [document.id]: true }));
                            if (!reviewDraft) editSavedReview(savedReview);
                            requestAnimationFrame(() => {
                              window.document.getElementById("review-form-" + document.id)?.querySelector("select")?.focus();
                            });
                          },
                        },
                        savedReview && {
                          label: "Analyze again",
                          disabled: analyzingDocumentId !== null,
                          run: () => {
                            setExpanded((current) => ({ ...current, [document.id]: true }));
                            void analyzeDocument(document);
                          },
                        },
                        { label: "Download", run: () => void openDocument(document, true) },
                        canDelete && { label: "Delete document", danger: true, run: () => void deleteDocument(document) },
                      ]}
                    />
                  </div>
                  <div id={"document-details-" + document.id} hidden={!expanded[document.id]}>
                    {expanded[document.id] !== undefined && (
                      <div className={styles.documentContent}>
                        <div className={styles.documentActions}>
                          {savedReview ? (
                            <div>
                              <h3 className={styles.panelTitle}>{friendlyType} details</h3>
                              <small className={styles.optional}>Saved {formatTimestamp(savedReview.reviewed_at)}</small>
                            </div>
                          ) : (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={
                                analyzingDocumentId !== null ||
                                isOpening ||
                                isDownloading ||
                                isDeleting
                              }
                              onClick={() => void analyzeDocument(document)}
                            >
                              {isAnalyzing ? "Analyzing…" : "Analyze"}
                            </Button>
                          )}
                          {!savedReview && !reviewDraft ? (
                            <Button size="sm" variant="secondary" disabled={isDeleting}
                              onClick={() => enterDetailsManually(document)}>
                              Enter details manually
                            </Button>
                          ) : null}
                        </div>

                        {isAnalyzing ? (
                          <p className={styles.analysisStatus} role="status">
                            Analyzing the private original document…
                          </p>
                        ) : null}
                        {analysisError ? (
                          <p className={styles.analysisError} role="alert">
                            {analysisError}
                          </p>
                        ) : null}
                        {savedReview && <SavedDocumentReview review={savedReview} />}

                        <DocumentMaintenanceLinks
                          currentUserId={currentUserId}
                          documentId={document.id}
                          garageId={garageId}
                          vehicleId={vehicleId}
                          filename={document.filename}
                          review={savedReview?.document_type === "repair_invoice" ? savedReview : undefined}
                          maintenanceItems={maintenanceItems}
                          links={maintenanceDocumentLinks.filter(
                            (link) => link.document_id === document.id,
                          )}
                          onDocumentRelationshipsChanged={async () => !!(await loadDocuments())}
                          onMaintenanceDataChanged={onMaintenanceDataChange}
                          onAnnounce={setAnnouncement}
                          onRevealMaintenance={onRevealMaintenance}
                          onCreateMaintenance={reviewDraft ? undefined : onCreateMaintenance}
                        />

                        {analysis ? (
                          <DocumentAnalysisProposal
                            analysis={analysis}
                            onDiscardProposal={() => discardProposal(document.id)}
                            onUseProposal={() =>
                              applyProposalAsDraft(document.id, analysis)
                            }
                          />
                        ) : null}

                        {reviewDraft ? (
                          <div id={"review-form-" + document.id}>
                            <DocumentReviewForm
                              draft={reviewDraft}
                              evidence={isAiDraft ? draftEvidence : null}
                              isSaving={isSavingReview}
                              error={reviewError ?? null}
                              isAiDraft={isAiDraft}
                              onChange={(draft) =>
                                setDraftByDocumentId((current) => ({
                                  ...current,
                                  [document.id]: draft,
                                }))
                              }
                              onCancel={() => clearReviewDraft(document.id)}
                              onSubmit={(event) => void saveReview(document, event)}
                            />
                          </div>
                        ) : null}

                        {!reviewDraft && reviewError ? (
                          <p className={styles.analysisError} role="alert">
                            {reviewError}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {visible.size < matching.size && (
            <Button onClick={() => setLimit(limit + 50)}>
              Show more documents ({visible.size} of {matching.size})
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
