"use client";

import { type FormEvent, type RefObject, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { supabase } from "@/lib/supabaseClient";
import { createUuidV4 } from "@/lib/uuid";
import type { TablesInsert } from "@/lib/database.types";
import styles from "./VehicleDocumentsSection.module.css";

const BUCKET_NAME = "vehicle-documents";
type VehicleDocumentInsert = TablesInsert<"vehicle_documents">;
export type DocumentType =
  | "repair_invoice"
  | "registration"
  | "inspection"
  | "insurance"
  | "other";

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;

const extensionByMimeType = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
} as const;

type AcceptedMimeType = keyof typeof extensionByMimeType;

const acceptedMimeTypes = Object.keys(extensionByMimeType) as AcceptedMimeType[];
const fileAcceptValue = acceptedMimeTypes.join(",");

export const documentTypeOptions: Array<{ label: string; value: DocumentType }> = [
  { label: "Repair invoice", value: "repair_invoice" },
  { label: "Registration", value: "registration" },
  { label: "Inspection", value: "inspection" },
  { label: "Insurance", value: "insurance" },
  { label: "Other", value: "other" },
];

function isAcceptedMimeType(value: string): value is AcceptedMimeType {
  return Object.hasOwn(extensionByMimeType, value);
}

function hasInvalidFilenameCharacter(filename: string) {
  return Array.from(filename).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || character === "/" || character === "\\";
  });
}

function validateFile(file: File) {
  if (file.size <= 0) return "Choose a non-empty document.";
  if (file.size > MAX_FILE_SIZE_BYTES) return "Documents must be 15 MB or smaller.";
  if (!isAcceptedMimeType(file.type)) {
    return "Choose a PDF, JPEG, PNG, WebP, HEIC, or HEIF file.";
  }
  if (
    file.name.length === 0 ||
    file.name.length > 255 ||
    file.name !== file.name.trim() ||
    hasInvalidFilenameCharacter(file.name)
  ) {
    return "The original filename is not supported. Remove path characters, control characters, or leading and trailing spaces.";
  }

  return null;
}

export type UploadedDocument = { id: string; filename: string };

export function DocumentUploadForm({
  garageId, vehicleId, currentUserId, fileInputRef, onUploaded, onCancel, onBusy, submitLabel,
}: {
  garageId: string;
  vehicleId: string;
  currentUserId: string;
  fileInputRef?: RefObject<HTMLInputElement | null>;
  onUploaded: (document: UploadedDocument) => Promise<void>;
  onBusy?: (busy: boolean) => void;
  onCancel: () => void;
  submitLabel: string;
}) {
  const submitting = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState<DocumentType | "">("");
  const [documentDate, setDocumentDate] = useState("");
  const [isUploading, setIsUploading] = useState(false);

  async function uploadDocument() {
    if (!selectedFile || isUploading) return;

    const validationError = validateFile(selectedFile);
    if (validationError) {
      setActionError(validationError);
      fileInputRef?.current?.focus();
      return;
    }

    const mimeType = selectedFile.type;
    if (!isAcceptedMimeType(mimeType)) return;

    let documentId: string;
    try {
      documentId = createUuidV4();
    } catch (error: unknown) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Secure random UUID generation is not available in this browser.",
      );
      return;
    }

    setActionError(null);

    const extension = extensionByMimeType[mimeType];
    const storagePath = `${garageId}/${vehicleId}/${documentId}/original.${extension}`;
    const payload: VehicleDocumentInsert = {
      id: documentId,
      garage_id: garageId,
      vehicle_id: vehicleId,
      uploaded_by: currentUserId,
      storage_path: storagePath,
      filename: selectedFile.name,
      mime_type: mimeType,
      document_type: documentType || null,
      document_date: documentDate || null,
    };

    const { error: metadataError } = await supabase
      .from("vehicle_documents")
      .insert(payload);

    if (metadataError) {
      setActionError(metadataError.message);
      return;
    }

    const { error: storageError } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(storagePath, selectedFile, {
        cacheControl: "3600",
        contentType: mimeType,
        upsert: false,
      });

    if (storageError) {
      const { data: removedMetadata, error: cleanupError } = await supabase
        .from("vehicle_documents")
        .delete()
        .eq("id", documentId)
        .eq("garage_id", garageId)
        .eq("vehicle_id", vehicleId)
        .select("id")
        .maybeSingle();

      const cleanupFailed = cleanupError || !removedMetadata;
      setActionError(
        cleanupFailed
          ? `${storageError.message} Metadata cleanup also failed; retry or contact the garage owner.`
          : storageError.message,
      );
      return;
    }

    await onUploaded({ id: documentId, filename: selectedFile.name });
  }

  async function submitUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setIsUploading(true);
    onBusy?.(true);
    try {
      await uploadDocument();
    } catch {
      setActionError("Could not confirm the upload. Check Documents before uploading again.");
    } finally {
      submitting.current = false;
      setIsUploading(false);
      onBusy?.(false);
    }
  }

  return (
    <form onSubmit={submitUpload}>
      <div className={styles.formGrid}>
        <label className={`${styles.label} ${styles.fileField}`}>
          File
          <input
            ref={fileInputRef}
            type="file"
            required
            disabled={isUploading}
            accept={fileAcceptValue}
            className={styles.fileInput}
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              setSelectedFile(file);
              setActionError(file ? validateFile(file) : null);
            }}
          />
          <span className={styles.fileHelp}>
            PDF, JPEG, PNG, WebP, HEIC, or HEIF · 15 MB maximum
          </span>
        </label>

        <label className={styles.label}>
          Document type <span className={styles.optional}>(optional)</span>
          <select
            value={documentType}
            disabled={isUploading}
            className={styles.input}
            onChange={(event) =>
              setDocumentType(event.target.value as DocumentType | "")
            }
          >
            <option value="">Not specified</option>
            {documentTypeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.label}>
          Document date <span className={styles.optional}>(optional)</span>
          <input
            type="date"
            value={documentDate}
            disabled={isUploading}
            className={styles.input}
            onChange={(event) => setDocumentDate(event.target.value)}
          />
        </label>
      </div>

      {actionError ? (
        <p role="alert" className={styles.errorMessage}>
          {actionError}
        </p>
      ) : null}

      <div className={styles.formActions}>
        <Button
          variant="ghost"
          disabled={isUploading}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!selectedFile || isUploading || !!actionError}>
          {isUploading ? "Uploading…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
