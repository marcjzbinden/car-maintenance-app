"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { formatDateOnly, getLocalDateInputValue } from "@/lib/maintenanceDates";
import { latestGroups, mileageHistory, type MileageGroup, type Reading, type Service } from "@/lib/mileage";
import { loadReadings, type MileageScope } from "@/lib/vehicleMileage";
import { createUuidV4 } from "@/lib/uuid";
import { ReadingDialog, type ReadingDraft } from "./ReadingDialog";
import styles from "./mileage.module.css";

type Props = {
  vehicle: { id: string; garage_id: string; nickname: string };
  userId: string;
  owner: boolean;
  services: Service[];
  incomplete: boolean;
  refresh: () => Promise<{ maintenance: Service[] }>;
  reveal: (item: Service) => void;
};

function sources(group: MileageGroup) {
  const manual = group.sources.some(source => source.kind === "manual");
  const service = group.sources.some(source => source.kind === "service");
  const label = manual && service ? "Manual + service" : manual ? "Manual" : "Service";
  return group.sources.length > 1 ? label + " (" + group.sources.length + ")" : label;
}

const pageSize = 50;

export function MileageSection({ vehicle, userId, owner, services, incomplete, refresh, reveal }: Props) {
  const scope = useMemo<MileageScope>(() => ({
    garage_id: vehicle.garage_id, vehicle_id: vehicle.id,
  }), [vehicle.garage_id, vehicle.id]);
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [offset, setOffset] = useState(0);
  const [draft, setDraft] = useState<ReadingDraft | null>(null);
  const [notice, setNotice] = useState("");
  const [today, setToday] = useState(getLocalDateInputValue);
  const opener = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    loadReadings(scope, userId).then(rows => {
      if (active) setReadings(rows);
    }).catch(() => { if (active) setFailed(true); });
    const updateDay = () => setToday(getLocalDateInputValue());
    const timer = window.setInterval(updateDay, 60_000);
    window.addEventListener("focus", updateDay);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", updateDay);
    };
  }, [scope, userId]);

  async function reload() {
    try {
      const [rows, { maintenance }] = await Promise.all([loadReadings(scope, userId), refresh()]);
      setReadings(rows);
      setFailed(false);
      return { rows, services: maintenance };
    } catch (error) {
      setFailed(true);
      throw error;
    }
  }

  const history = useMemo(() => mileageHistory(readings ?? [], services), [readings, services]);
  const latest = latestGroups(history, today);
  const first = latest[0];
  const future = history[0]?.day > today;
  const start = offset >= history.length ? 0 : offset;
  const unavailable = failed || incomplete;
  function changePage(next: number) {
    setOffset(next);
    requestAnimationFrame(() => list.current?.focus());
  }

  function open(trigger: HTMLButtonElement, row?: Reading, remove = false) {
    opener.current = trigger;
    setNotice("");
    setDraft({ id: row?.id ?? createUuidV4(), row, remove });
  }

  function close(message?: string) {
    setDraft(null);
    if (message) setNotice(message);
    requestAnimationFrame(() => {
      const target = opener.current;
      if (target?.isConnected && !message) target.focus();
      else heading.current?.focus();
    });
  }

  return (
    <section className={styles.section} aria-labelledby="mileage-heading">
      <div className={styles.bar}>
        <div>
          <h2 id="mileage-heading" ref={heading} tabIndex={-1}>Last recorded mileage</h2>
          {unavailable ? <p role="alert">Mileage unavailable. History may be incomplete.</p>
            : !readings ? <p role="status">Loading mileage…</p>
            : !first ? <strong>{future ? "Readings need review" : "No mileage recorded"}</strong>
            : first.conflict ? <>
              <strong className={styles.warn}>Readings need review</strong>
              <p>{formatDateOnly(first.day)} · {latest.slice(0, 3).map(g => g.miles.toLocaleString() + " mi").join(" / ")}
                {latest.length > 3 && " and " + (latest.length - 3) + " more"}</p>
            </> : <>
              <strong className={styles.value}>{first.miles.toLocaleString()} mi</strong>
              <p>{formatDateOnly(first.day)} · {sources(first)}</p>
              {first.decrease && <p className={styles.warn}>Lower than an earlier reading</p>}
            </>}
          {!unavailable && future && <p className={styles.warn}>Future dates excluded. Check history.</p>}
        </div>
        {unavailable ? <Button onClick={() => {
          setFailed(false);
          setReadings(null);
          void reload().catch(() => {});
        }}>Retry mileage</Button> : readings && (
          <div className={styles.actions}>
            <Button size="sm" onClick={event => open(event.currentTarget)}>Add reading</Button>
            {history.length > 0 && <Button variant="ghost" size="sm" aria-expanded={expanded}
              aria-controls="mileage-history" onClick={() => setExpanded(!expanded)}>
              {expanded ? "Hide mileage history" : "View mileage history"}
            </Button>}
          </div>
        )}
      </div>
      <div role="status">{notice}</div>
      <div id="mileage-history" ref={list} tabIndex={-1} hidden={!expanded || unavailable || !history.length}>
        {expanded && !unavailable && history.slice(start, start + pageSize).map(group => (
          <details key={group.day + "/" + group.miles} className={styles.group}>
            <summary>
              <span>{formatDateOnly(group.day)}</span>
              <b>{group.miles.toLocaleString()} mi</b>
              <span>{sources(group)}</span>
              {group.conflict && <span className={styles.warn}>Same-day conflict</span>}
              {group.decrease && <span className={styles.warn}>Mileage decreased</span>}
              {group.day > today && <span className={styles.warn}>Future date</span>}
            </summary>
            {group.sources.map((source, index) => {
              if (source.kind === "service") {
                const service = source.row;
                return <button key={"service-" + service.id} className={styles.service}
                  onClick={() => reveal(service)}>Service · {service.title} →</button>;
              }
              const manual = source.row;
              const mine = manual.created_by === userId;
              const number = group.sources.length > 1 ? " (" + (index + 1) + " of " + group.sources.length + ")" : "";
              return <div key={manual.id} className={styles.source}>
                <div>{mine ? "Your manual reading" : "Manual reading"}{number}
                  {number && <p className={styles.notes}>Entered {new Date(manual.created_at).toLocaleString()}</p>}
                  {manual.notes && <p className={styles.notes}>{manual.notes}</p>}
                </div>
                {(owner || mine) && <ActionMenu label={"Actions for manual reading " + formatDateOnly(group.day)
                  + ", " + group.miles.toLocaleString() + " mi" + number} actions={[
                  { label: "Edit reading", run: trigger => open(trigger, manual) },
                  owner && { label: "Delete reading", danger: true, run: trigger => open(trigger, manual, true) },
                ]} />}
              </div>;
            })}
          </details>
        ))}
        {history.length > pageSize && <div className={styles.actions}>
          <Button size="sm" disabled={!start} onClick={() => changePage(start - pageSize)}>Newer</Button>
          <span>{start + 1}–{Math.min(start + pageSize, history.length)} of {history.length}</span>
          <Button size="sm" disabled={start + pageSize >= history.length}
            onClick={() => changePage(start + pageSize)}>Older</Button>
        </div>}
      </div>
      {draft && <ReadingDialog draft={draft} scope={scope} userId={userId} name={vehicle.nickname}
        rows={readings ?? []} services={services} reload={reload} close={close} />}
    </section>
  );
}
