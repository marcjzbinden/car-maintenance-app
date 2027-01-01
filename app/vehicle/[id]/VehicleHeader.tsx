"use client";

import { useEffect, useId, useRef, useState } from "react";
import { PageHeader } from "@/components/ui";
import type { Tables } from "@/lib/database.types";
import { loadCollection } from "@/lib/loadCollection";
import { supabase } from "@/lib/supabaseClient";
import styles from "./vehicle-header.module.css";

export type VehicleRow = Pick<Tables<"vehicles">, "id" | "garage_id" | "nickname" | "year" | "make" | "model">;

function description(vehicle: VehicleRow) {
  return [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ");
}

export function VehicleHeader({ vehicle, onSwitch }: {
  vehicle: VehicleRow;
  onSwitch: (id: string) => void;
}) {
  const [choices, setChoices] = useState<VehicleRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const garageId = vehicle.garage_id;

  useEffect(() => {
    let active = true;
    loadCollection((from, to) => supabase.from("vehicles")
      .select("id, garage_id, nickname, year, make, model", { count: "exact" })
      .eq("garage_id", garageId).order("nickname").order("id").range(from, to), row => row.id)
      .then(rows => {
        if (!active) return;
        if (!rows.some(row => row.id === vehicle.id)) {
          setFailed(true);
          return;
        }
        setChoices(rows);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [garageId, vehicle.id, attempt]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div ref={root} className={styles.header} onKeyDown={event => {
      if (!open) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      const buttons = panel.current?.querySelectorAll("button");
      if (!buttons?.length) return;
      const index = Array.from(buttons).findIndex(button => button === document.activeElement);
      const next = { Home: 0, End: buttons.length - 1, ArrowDown: (index + 1) % buttons.length,
        ArrowUp: (index + buttons.length - 1) % buttons.length }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      buttons[next].focus();
    }}>
      <PageHeader className={styles.heading}
        title={choices.length < 2 ? vehicle.nickname : (
          <button type="button" ref={trigger} className={styles.trigger}
            aria-label={"Switch vehicle, current vehicle " + vehicle.nickname}
            aria-expanded={open} aria-controls={panelId}
            onClick={() => setOpen(!open)}
            onKeyDown={event => {
              if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                setOpen(true);
              }
            }}>
            <span>{vehicle.nickname}</span>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
              <path d="m5 8 5 5 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        description={description(vehicle) || "Vehicle details"} />
      {failed && <button type="button" className={styles.retry} onClick={() => {
        setFailed(false);
        setAttempt(previous => previous + 1);
      }}>Vehicle list unavailable. Retry</button>}
      <div id={panelId} ref={panel} role="group" aria-label="Garage vehicles" hidden={!open} className={styles.panel}>
        {open && choices.map(row => (
          <button type="button" key={row.id} aria-current={row.id === vehicle.id ? "page" : undefined}
            onClick={() => {
              close();
              if (row.id !== vehicle.id) onSwitch(row.id);
            }}>
            <span>{row.nickname}
              {description(row) && <small>{description(row)}</small>}
            </span>
            {row.id === vehicle.id && <span className={styles.current}>✓ Current</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
