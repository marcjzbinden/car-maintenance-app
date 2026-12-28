"use client";

import { useEffect, useId, useRef } from "react";
import styles from "./ActionMenu.module.css";

type Action = {
  label: string;
  disabled?: boolean;
  danger?: boolean;
  run: (trigger: HTMLButtonElement) => void;
};

export function ActionMenu({ label, actions, caption, disabled }: {
  label: string;
  actions: (Action | false | undefined)[];
  caption?: string;
  disabled?: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const listeners = useRef<AbortController | null>(null);

  useEffect(() => () => listeners.current?.abort(), []);

  // Native auto popovers handle light dismissal and escape in the browser's top layer.
  function position(panel: HTMLDivElement) {
    const button = trigger.current;
    if (!button) return;
    const bounds = button.getBoundingClientRect();
    if (bounds.bottom < 0 || bounds.top > window.innerHeight) {
      panel.hidePopover();
      return;
    }
    const height = panel.offsetHeight;
    const top = bounds.bottom + height + 12 <= window.innerHeight
      ? bounds.bottom + 4 : bounds.top - height - 4;
    panel.style.top = Math.max(8, top) + "px";
    panel.style.left = Math.max(8, bounds.right - panel.offsetWidth) + "px";
  }

  return (
    <div className={styles.root} onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
        event.currentTarget.querySelector<HTMLElement>(":popover-open")?.hidePopover();
      }
    }}>
      <button type="button" ref={trigger} aria-label={label} disabled={disabled}
        className={caption ? styles.caption : styles.trigger} popoverTarget={id}>
        {caption ?? <span aria-hidden="true">•••</span>}
      </button>
      <div id={id} popover="auto" role="group" aria-label={label} className={styles.panel}
        onToggle={(event) => {
          listeners.current?.abort();
          if (event.newState !== "open") return;
          const panel = event.currentTarget;
          position(panel);
          panel.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
          const controller = new AbortController();
          listeners.current = controller;
          const reposition = () => {
            if (!panel.isConnected || !panel.matches(":popover-open")) controller.abort();
            else position(panel);
          };
          window.addEventListener("resize", reposition, { signal: controller.signal });
          window.addEventListener("scroll", reposition, { signal: controller.signal });

        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.hidePopover();
            trigger.current?.focus();
          }
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"));
          const index = buttons.findIndex((button) => button === document.activeElement);
          const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
            : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }}>
        {actions.map((action) => action && (
          <button key={action.label} type="button" disabled={action.disabled}
            className={action.danger ? styles.danger : undefined}
            onClick={(event) => {
              const button = trigger.current;
              if (!button) return;
              event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              button.focus({ preventScroll: true });
              action.run(button);
            }}>
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}
