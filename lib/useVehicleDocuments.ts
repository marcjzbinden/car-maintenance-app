"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Tables } from "@/lib/database.types";
import { supabase } from "@/lib/supabaseClient";

type DocumentReview = Tables<"vehicle_document_reviews">;
type Snapshot = {
  garageId: string;
  vehicleId: string;
  documents: Tables<"vehicle_documents">[];
  links: Tables<"maintenance_item_documents">[];
  reviewsByDocumentId: Record<string, DocumentReview>;
};

export function useVehicleDocuments(garageId: string | null, vehicleId: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadState, setLoadState] = useState<{ garageId: string; vehicleId: string; error: string | null } | null>(null);
  const request = useRef(0);
  const invalidateRequest = useCallback(() => { request.current++; }, []);

  const loadDocuments = useCallback(async () => {
    if (!garageId) return false;
    const id = ++request.current;
    try {
      const result = await supabase.from("vehicle_documents").select("*")
        .eq("garage_id", garageId).eq("vehicle_id", vehicleId).order("created_at", { ascending: false });
      if (result.error) throw new Error(result.error.message);
      const documents = result.data;
      const documentIds = documents.map((document) => document.id);
      let links: Snapshot["links"] = [];
      let reviewsByDocumentId: Snapshot["reviewsByDocumentId"] = {};
      if (documentIds.length) {
        const [reviews, relationships] = await Promise.all([
          supabase.from("vehicle_document_reviews").select("*").in("document_id", documentIds),
          supabase.from("maintenance_item_documents").select("*")
            .eq("vehicle_id", vehicleId).in("document_id", documentIds),
        ]);
        if (reviews.error) throw new Error(`Document reviews could not be loaded. ${reviews.error.message}`);
        if (relationships.error) throw new Error(`Maintenance links could not be loaded. ${relationships.error.message}`);
        links = relationships.data;
        reviewsByDocumentId = Object.fromEntries(reviews.data.map((review) => [review.document_id, review]));
      }
      if (id !== request.current) return false;
      const loaded = { garageId, vehicleId, documents, links, reviewsByDocumentId };
      setSnapshot(loaded);
      setLoadState({ garageId, vehicleId, error: null });
      return loaded;
    } catch (error) {
      if (id === request.current) {
        setLoadState({ garageId, vehicleId, error: error instanceof Error ? error.message : "Documents could not be loaded." });
      }
      return false;
    }
  }, [garageId, vehicleId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDocuments(), 0);
    return () => {
      window.clearTimeout(timer);
      invalidateRequest();
    };
  }, [invalidateRequest, loadDocuments]);

  function removeDocument(documentId: string) {
    invalidateRequest();
    setSnapshot((current) => {
      if (!current || current.garageId !== garageId || current.vehicleId !== vehicleId) return current;
      const reviewsByDocumentId = { ...current.reviewsByDocumentId };
      delete reviewsByDocumentId[documentId];
      return {
        ...current, reviewsByDocumentId,
        documents: current.documents.filter((document) => document.id !== documentId),
        links: current.links.filter((link) => link.document_id !== documentId),
      };
    });
  }

  function storeReview(review: DocumentReview) {
    invalidateRequest();
    setSnapshot((current) => current?.garageId === garageId && current.vehicleId === vehicleId
      ? { ...current, reviewsByDocumentId: { ...current.reviewsByDocumentId, [review.document_id]: review } }
      : current);
  }

  const current = snapshot?.vehicleId === vehicleId && snapshot.garageId === garageId ? snapshot : null;
  const status = loadState?.vehicleId === vehicleId && loadState.garageId === garageId ? loadState : null;
  return {
    documents: current?.documents ?? [], links: current?.links ?? [],
    reviewsByDocumentId: current?.reviewsByDocumentId ?? {},
    isLoading: !status, loadError: status?.error ?? null,
    loadDocuments, removeDocument, storeReview,
  };
}
