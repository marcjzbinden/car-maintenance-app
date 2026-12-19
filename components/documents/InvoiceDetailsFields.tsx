"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui";
import {
  formatInvoiceDate, getInvoiceValues, parseAttributableCost, serviceCostFormat,
  type InvoiceSource, type ServiceDetails, type ServiceDraft,
} from "@/lib/maintenanceInvoiceDetails";
import styles from "./InvoiceDetailsFields.module.css";

type Props = {
  source: InvoiceSource;
  targetId: string;
  current: ServiceDraft;
  serviceFields: boolean;
  completeFromInvoice?: boolean;
  joining?: boolean;
  busy?: boolean;
  action: string;
  onApply: (details: ServiceDetails, source: InvoiceSource) => void | Promise<void>;
};

export function SharedInvoiceCostWarning({ source, targetId, joining = false, summary }: {
  source: InvoiceSource;
  targetId: string;
  joining?: boolean;
  summary?: string;
}) {
  const others = source.linkedItems.filter((item) => item.id !== targetId);
  if (!others.length) return summary ? <p className={styles.summary}>{summary}</p> : null;

  return (
    <details className={styles.warning}>
      <summary>
        {summary ?? (joining ? "This link would share the invoice. Check for double-counting."
          : "This invoice is shared. Check for double-counting.")}
      </summary>
      <ul>
        {others.map((item) => (
          <li key={item.id}>{item.title} · maintenance cost {item.service_cost === null
            ? "unset" : serviceCostFormat.format(item.service_cost)}</li>
        ))}
      </ul>
    </details>
  );
}

export function InvoiceDetailsFields({
  source, targetId, current, serviceFields, completeFromInvoice = false,
  joining = false, busy = false, action, onApply,
}: Props) {
  const id = useId();
  const [version, setVersion] = useState(source.review.reviewed_at);
  const [useDate, setUseDate] = useState(false);
  const [useMileage, setUseMileage] = useState(false);
  const [performer, setPerformer] = useState<"current" | "provider" | "self">("current");
  const [useCost, setUseCost] = useState(false);
  const [costMode, setCostMode] = useState<"full" | "portion" | "clear">("portion");
  const [portion, setPortion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { date, mileage, provider, total } = getInvoiceValues(source.review);
  const showService = serviceFields || completeFromInvoice;
  const allowService = serviceFields || (completeFromInvoice && useDate && !!date);
  const stale = version !== source.review.reviewed_at;

  function apply() {
    if (stale || busy) return;
    setError(null);
    const details: ServiceDetails = {};
    if (showService && useDate && date) details.date = date;
    if (allowService && useMileage && mileage !== null) details.mileage = mileage;
    if (performer === "provider" && provider) details.performer = { provider, selfPerformed: false };
    if (performer === "self") details.performer = { provider: null, selfPerformed: true };
    if (allowService && useCost) {
      if (costMode === "clear") details.cost = null;
      if (costMode === "full" && total !== null) details.cost = total;
      if (costMode === "portion") {
        const parsed = parseAttributableCost(portion, total);
        if (parsed.error) {
          setError(parsed.error);
          return;
        }
        details.cost = parsed.value;
      }
    }
    if (Object.keys(details).length === 0) {
      setError("Choose at least one invoice detail to apply.");
      return;
    }
    void onApply(details, source);
  }

  return (
    <fieldset className={styles.fields} disabled={busy}>
      <legend>Invoice details to apply</legend>
      {stale ? (
        <div>
          <p role="alert">This invoice review changed. Review the latest values before applying them.</p>
          <Button size="sm" variant="secondary" onClick={() => {
            setVersion(source.review.reviewed_at);
            setUseDate(false);
            setUseMileage(false);
            setPerformer("current");
            setUseCost(false);
            setCostMode("portion");
            setPortion("");
            setError(null);
          }}>Review latest invoice</Button>
        </div>
      ) : (
        <>
          {showService && date ? (
            <label className={styles.choice}>
              <input type="checkbox" checked={useDate} onChange={(event) => setUseDate(event.target.checked)} />
              <span>{completeFromInvoice ? "Complete using invoice date" : "Use invoice service date"}
                {" "}({current.date ? formatInvoiceDate(current.date) : "unset"} → {formatInvoiceDate(date)})</span>
            </label>
          ) : null}
          {showService && mileage !== null ? (
            <label className={styles.choice}>
              <input type="checkbox" disabled={!allowService} checked={allowService && useMileage}
                onChange={(event) => setUseMileage(event.target.checked)} />
              <span>Use invoice mileage ({current.mileage || "unset"} → {mileage.toLocaleString()} mi)</span>
            </label>
          ) : null}
          <div className={styles.group}>
            <span>Performer</span>
            <label className={styles.choice}>
              <input type="radio" name={`${id}-performer`} checked={performer === "current"} onChange={() => setPerformer("current")} />
              Keep current performer ({current.selfPerformed ? "self-performed" : current.provider || "unset"})
            </label>
            <label className={styles.choice}>
              <input type="radio" name={`${id}-performer`} checked={performer === "provider"} disabled={!provider}
                onChange={() => setPerformer("provider")} />
              {provider ? `Use invoice provider (${provider})` : "Use invoice provider (unavailable)"}
            </label>
            <label className={styles.choice}>
              <input type="radio" name={`${id}-performer`} checked={performer === "self"} onChange={() => setPerformer("self")} />
              Self-performed
            </label>
          </div>
          {showService ? (
            <div className={styles.group}>
              <label className={styles.choice}>
                <input type="checkbox" disabled={!allowService} checked={allowService && useCost}
                  onChange={(event) => setUseCost(event.target.checked)} />
                Change service cost (current: {current.cost ? `$${current.cost}` : "unset"})
              </label>
              {allowService && useCost ? (
                <>
                  {total !== null ? (
                    <label className={styles.choice}>
                      <input type="radio" name={`${id}-cost`}
                        checked={costMode === "full"} onChange={() => setCostMode("full")} />
                      Use full invoice total ({serviceCostFormat.format(total)})
                    </label>
                  ) : null}
                  <label className={styles.choice}>
                    <input type="radio" name={`${id}-cost`} checked={costMode === "portion"} onChange={() => setCostMode("portion")} />
                    Enter an attributable amount
                  </label>
                  {costMode === "portion" ? (
                    <label className={styles.amount}>
                      Attributable amount (USD)
                      <input className={styles.input} inputMode="decimal" value={portion} onChange={(event) => setPortion(event.target.value)} />
                    </label>
                  ) : null}
                  <label className={styles.choice}>
                    <input type="radio" name={`${id}-cost`} checked={costMode === "clear"} onChange={() => setCostMode("clear")} />
                    Clear recorded cost
                  </label>
                </>
              ) : null}
              <SharedInvoiceCostWarning source={source} targetId={targetId} joining={joining} />
            </div>
          ) : null}
          {showService && !allowService ? <p className={styles.summary}>Choose invoice completion to apply mileage or cost.</p> : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <Button size="sm" variant="secondary" onClick={apply}>{action}</Button>
        </>
      )}
    </fieldset>
  );
}
