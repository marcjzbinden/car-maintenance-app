"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { getLocalDateInputValue } from "@/lib/maintenanceDates";
import {
  latestGroups, mileageHistory, mileageLabel, nearby, validateReading,
  type Reading, type ReadingValues, type Service,
} from "@/lib/mileage";
import { supabase } from "@/lib/supabaseClient";
import { checkReadingSession, recoverReading, type MileageScope, type Submission } from "@/lib/vehicleMileage";
import form from "./vehicle-detail.module.css";
import styles from "./mileage.module.css";

export type ReadingDraft = { id: string; row?: Reading; remove: boolean };
type Snapshot = { rows: Reading[]; services: Service[] };
type Props = Snapshot & {
  draft: ReadingDraft;
  scope: MileageScope;
  name: string;
  userId: string;
  reload: () => Promise<Snapshot>;
  close: (message?: string) => void;
};

function preview(snapshot: Snapshot, id: string, values: ReadingValues | null, today: string) {
  const history = mileageHistory(snapshot.rows.filter(row => row.id !== id), snapshot.services)
    .filter(group => group.day <= today);
  const neighbors = values ? nearby(history, values.observed_on, values.mileage) : null;
  const latest = latestGroups(history, today);
  let after = latest.map(group => mileageLabel(group.day, group.miles));
  if (values && (!latest.length || values.observed_on >= latest[0].day)) {
    const label = mileageLabel(values.observed_on, values.mileage);
    if (!latest.length || values.observed_on > latest[0].day) after = [label];
    else if (!after.includes(label)) after.push(label);
  }
  const impact = after.length > 1 ? "Readings need review" : after[0] ?? "No mileage recorded";
  return { neighbors, impact, evidence: JSON.stringify([neighbors?.groups, latest, today]) };
}

function describe(row: Reading) {
  return mileageLabel(row.observed_on, row.mileage) + (row.notes ? " · " + row.notes : "");
}

export function ReadingDialog({ draft, scope, name, userId, rows, services, reload, close }: Props) {
  const { id, remove } = draft;
  const [original, setOriginal] = useState(draft.row);
  const [day, setDay] = useState(() => original?.observed_on ?? getLocalDateInputValue());
  const [miles, setMiles] = useState(original?.mileage.toString() ?? "");
  const [notes, setNotes] = useState(original?.notes ?? "");
  const [error, setError] = useState("");
  const [ack, setAck] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Submission | null>(null);
  const [stale, setStale] = useState(false);
  const saving = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const today = getLocalDateInputValue();
  const input = useMemo(() => validateReading(day, miles, notes), [day, miles, notes]);
  const result = useMemo(() => preview({ rows, services }, id,
    remove || typeof input === "string" ? null : input, today), [rows, services, id, remove, input, today]);
  const { neighbors, impact, evidence } = result;
  const observationChanged = !original || (typeof input !== "string" &&
    (original.observed_on !== input.observed_on || original.mileage !== input.mileage));
  const needsAck = observationChanged && (neighbors?.decrease || neighbors?.duplicate);
  const latest = rows.find(row => row.id === id);
  const changed = !!original && latest?.updated_at !== original.updated_at;
  const locked = busy || !!pending;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function cancel() {
    if (saving.current) return;
    if (pending && !window.confirm("This save may have succeeded. Leave recovery and check history before adding another reading?")) return;
    close();
  }

  async function saved(message: string) {
    try {
      await reload();
      close(message);
    } catch {
      close(message + " Retry to refresh mileage history.");
    }
  }

  async function submit() {
    if (saving.current) return;
    setError("");
    const parsed = validateReading(day, miles, notes);
    if (!remove && typeof parsed === "string" && !pending) {
      setError(parsed);
      return;
    }
    if (!pending && needsAck && ack !== evidence) {
      setError("Acknowledge the mileage warning before saving.");
      return;
    }

    saving.current = true;
    setBusy(true);
    try {
      await checkReadingSession(userId);
      if (pending) {
        const status = await recoverReading(pending, userId);
        if (status === "matched") return await saved("Previous save confirmed.");
        if (status === "different") {
          setError("This ID belongs to a different reading. Check history before continuing.");
          return;
        }
      }

      const fresh = await reload();
      const current = fresh.rows.find(row => row.id === id);
      if (original && current?.updated_at !== original.updated_at) {
        setStale(true);
        return;
      }
      const values = pending ?? (typeof parsed === "string" ? null : parsed);
      const now = getLocalDateInputValue();
      if (!remove && (!values || values.observed_on > now)) {
        setError("Check the observation date before saving.");
        return;
      }
      if (preview(fresh, id, remove ? null : values, now).evidence !== evidence) {
        setAck("");
        setError("Mileage history changed. Review the latest readings and confirm again.");
        return;
      }

      if (!original && values) {
        const payload = pending ?? { ...scope, ...values, id };
        setPending(payload);
        const response = await supabase.from("vehicle_odometer_readings").insert(payload).select("id");
        if (!response.error && response.data.length === 1 && response.data[0].id === id) {
          return await saved("Reading added.");
        }
        if (!pending && response.status >= 400 && response.status < 500
          && response.error?.code !== "23505" && response.status !== 408) {
          setPending(null);
          setError("Reading could not be added. Check your access and entries.");
          return;
        }
        const status = await recoverReading(payload, userId);
        if (status === "matched") return await saved("Previous save confirmed.");
        setError(status === "different" ? "The saved reading differs from your draft. Check history."
          : "Save uncertain. Retry the same save to verify it.");
        return;
      }
      if (!original) return;
      // Postgres timestamps carry microseconds. Never pass this version through Date.
      const match = { ...scope, id, updated_at: original.updated_at };
      const table = supabase.from("vehicle_odometer_readings");
      let write;
      if (remove) {
        write = table.delete();
      } else {
        if (!values) return;
        write = table.update({ mileage: values.mileage, observed_on: values.observed_on, notes: values.notes });
      }
      const { data, error } = await write.match(match).select("id");
      if (error || data.length !== 1 || data[0].id !== id) {
        setStale(true);
        await reload();
        return;
      }
      await saved(remove ? "Reading deleted." : "Reading updated.");
    } catch {
      setError("Could not verify the reading. Check your connection and account, then retry.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  return (
    <dialog ref={dialog} className={form.dialog} aria-labelledby="reading-title" aria-describedby="reading-vehicle"
      onCancel={event => { event.preventDefault(); cancel(); }}>
      <Card tone="elevated" padding="lg">
        <h2 className={form.dialogTitle} id="reading-title">
          {remove ? "Delete reading?" : original ? "Edit reading" : "Add reading"}
        </h2>
        <p className={form.dialogDescription} id="reading-vehicle">{name}</p>
        <form className={form.dialogForm} onSubmit={event => { event.preventDefault(); void submit(); }}>
          {original && <div className={styles.notes}>
            <p>{remove ? "Manual reading" : "Previous reading"} · {describe(original)}</p>
            <p>Entered {new Date(original.created_at).toLocaleString()}</p>
          </div>}
          {remove ? <p>Only this manual reading will be deleted. Other readings and services will remain.</p> : <>
            <label className={form.label}>Mileage (mi)
              <input className={form.input} inputMode="numeric" required disabled={locked}
                value={miles} onChange={event => { setMiles(event.target.value); setAck(""); setError(""); }} />
            </label>
            <label className={form.label}>Observation date
              <input className={form.input} type="date" min="0001-01-01" max={today} required disabled={locked}
                value={day} onChange={event => { setDay(event.target.value); setAck(""); setError(""); }} />
            </label>
            <label className={form.label}>Notes <span className={form.optional}>(optional)</span>
              <textarea className={form.textarea} value={notes} disabled={locked}
                onChange={event => setNotes(event.target.value)} />
            </label>
          </>}
          {neighbors && neighbors.groups.length > 0 && <div className={styles.context}>
            <b>Nearby readings</b>
            {neighbors.groups.map(group => <p key={group.day + "/" + group.miles}>
              {mileageLabel(group.day, group.miles)} · {group.sources.map(source =>
                source.kind === "service" ? source.row.title : "Manual").join(", ")}
            </p>)}
          </div>}
          {(remove || typeof input !== "string") && <p className={styles.context}>Last recorded after {remove ? "deletion" : "save"} · {impact}</p>}
          {neighbors?.conflict && <p className={styles.warn}>Different readings on this date will be kept for review.</p>}
          {needsAck && <div className={styles.warning}>
            {neighbors?.duplicate && <p>This date and mileage already exist. Cancel to keep just the existing sources.</p>}
            {neighbors?.decrease && <p>Mileage decreases between readings. Check the date and mileage.</p>}
            <label className={styles.ack}><input type="checkbox" checked={ack === evidence} disabled={busy}
              onChange={event => setAck(event.target.checked ? evidence : "")} />
              {neighbors.duplicate ? "Keep another source for this reading" : "I checked this decrease"}
              {neighbors.duplicate && neighbors.decrease && " and acknowledge the decrease"}
            </label>
          </div>}
          {original && (changed || stale) && <div className={styles.warning} role="alert">
            {!latest ? "This reading was removed or is no longer accessible."
              : changed ? "Reading changed. Latest version: " + describe(latest)
              : "Could not confirm this change. Check your access and try again."}
            {latest && changed && !remove && <Button disabled={busy} onClick={() => {
              setOriginal(latest);
              setAck("");
              setStale(false);
              setError("");
            }}>Keep draft and review against latest</Button>}
          </div>}
          {pending && !busy && <p role="status">Save uncertain. Retry checks the original reading ID and values first.</p>}
          {error && <p role="alert" className={form.dialogError}>{error}</p>}
          <div className={form.formActions}>
            <Button onClick={cancel} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || changed} variant={remove ? "danger" : "primary"}>
              {busy ? "Checking…" : remove ? "Delete reading" : pending ? "Retry same save" : "Save reading"}
            </Button>
          </div>
        </form>
      </Card>
    </dialog>
  );
}
