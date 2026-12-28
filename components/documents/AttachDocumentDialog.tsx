"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { ensureMaintenanceLink } from "@/lib/maintenanceDocumentLink";
import type { MaintenanceInvoiceItem } from "@/lib/maintenanceInvoiceDetails";
import type { useVehicleDocuments } from "@/lib/useVehicleDocuments";
import { DocumentUploadForm, type UploadedDocument } from "./DocumentUploadForm";
import styles from "./DocumentMaintenanceLinks.module.css";

export function AttachDocumentDialog({ item, userId, data, onClose }: {
  item: MaintenanceInvoiceItem;
  userId: string;
  data: ReturnType<typeof useVehicleDocuments>;
  onClose: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const linking = useRef(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"upload" | "existing" | null>(null);
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<UploadedDocument | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (mode) dialog.current?.querySelector<HTMLInputElement>("input")?.focus();
  }, [mode]);

  const linked = new Set(data.links.filter((link) => link.maintenance_item_id === item.id)
    .map((link) => link.document_id));
  const choices = data.documents.filter((doc) => doc.garage_id === item.garage_id &&
    doc.vehicle_id === item.vehicle_id && doc.filename.toLowerCase().includes(query.trim().toLowerCase()));

  function cancel() {
    if (busy || linking.current) return;
    onClose(pending ? error + " Check Documents before trying again." : "");
  }

  async function attach(doc: UploadedDocument) {
    if (linking.current) return;
    linking.current = true;
    setBusy(true);
    setPending(doc);
    setError("");
    try {
      const result = await ensureMaintenanceLink({
        vehicle_id: item.vehicle_id, maintenance_item_id: item.id, document_id: doc.id,
      });
      const refreshed = await data.loadDocuments().catch(() => false);
      if (result === "unconfirmed") {
        const prefix = mode === "upload" ? "Upload saved. " : "";
        setError(prefix + "Attachment could not be confirmed. Retry the link without uploading again.");
        requestAnimationFrame(() => dialog.current?.querySelector<HTMLButtonElement>("[data-retry]")?.focus());
        return;
      }
      onClose((result === "verified" ? "Attachment verified. " : "Document attached. ") +
        (refreshed ? doc.filename : "Reload to refresh the list."));
    } finally {
      linking.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="attach-heading" aria-describedby="attach-item"
      onCancel={(event) => { event.preventDefault(); cancel(); }}
      onClick={(event) => { if (event.target === event.currentTarget) cancel(); }}>
      <div className={styles.dialogBody}>
        <h2 id="attach-heading">Attach document</h2>
        <p id="attach-item">{item.title} · {item.completed_at ? "Completed" : "Open"}</p>
        {pending ? (
          <>
            <p role="status">{busy ? "Attaching " : ""}{pending.filename}</p>
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <div className={styles.linkedActions}>
              <Button disabled={busy} onClick={cancel}>Close</Button>
              <Button data-retry variant="primary" disabled={busy} onClick={() => void attach(pending)}>Retry link</Button>
            </div>
          </>
        ) : mode === "upload" ? (
          <DocumentUploadForm garageId={item.garage_id} vehicleId={item.vehicle_id} currentUserId={userId}
            submitLabel="Upload & attach" onBusy={setBusy} onCancel={cancel} onUploaded={attach} />
        ) : mode === "existing" ? (
          <>
            <input type="search" aria-label="Search vehicle documents" placeholder="Search filenames"
              className={styles.search} value={query} onChange={(event) => setQuery(event.target.value)} />
            {data.isLoading ? <p>Loading documents…</p> : data.loadError ? (
              <Button onClick={() => void data.loadDocuments()}>Retry loading documents</Button>
            ) : choices.length ? (
              <ul className={styles.options}>
                {choices.map((doc) => (
                  <li key={doc.id} className={styles.linkedItem}>
                    <span>
                      {doc.filename}
                      <small className={styles.fileDate}>
                        {doc.document_date ?? "Uploaded " + new Date(doc.created_at).toLocaleString()}
                      </small>
                    </span>
                    <Button size="sm" disabled={busy || linked.has(doc.id)} onClick={() => void attach(doc)}
                      aria-label={(linked.has(doc.id) ? "Attached " : "Attach ") + doc.filename}>
                      {linked.has(doc.id) ? "Attached" : "Attach"}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : <p>{query ? "No matching documents." : "No documents on this vehicle yet."}</p>}
            <Button onClick={cancel}>Cancel</Button>
          </>
        ) : (
          <>
            <Button variant="primary" onClick={() => setMode("upload")}>Upload new document</Button>
            <Button onClick={() => setMode("existing")}>Choose existing document</Button>
            <Button variant="ghost" onClick={cancel}>Cancel</Button>
          </>
        )}
      </div>
    </dialog>
  );
}
