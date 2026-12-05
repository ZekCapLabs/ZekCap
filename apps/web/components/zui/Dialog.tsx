"use client";

import React, { useEffect, useId, useState } from "react";

/** Modal dialog without Chromium top-layer inert lockout so wallet extensions stay interactive. */
export function ZDialog({
  open,
  title,
  onClose,
  children,
  id,
  dismissible = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  id?: string;
  dismissible?: boolean;
}) {
  const autoId = useId();
  const dialogId = id ?? `modal-${autoId}`;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissible) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, dismissible, onClose]);

  if (!open) return null;

  return (
    <div
      className="z-dialog-backdrop"
      data-lenis-prevent=""
      onClick={(e) => {
        if (dismissible && e.target === e.currentTarget) onClose();
      }}
    >
      <dialog
        id={dialogId}
        className="z-modal"
        open
        aria-modal="true"
        aria-labelledby={`${dialogId}-title`}
        data-lenis-prevent=""
      >
        <div className="dialoghead">
          <h2 id={`${dialogId}-title`}>{title}</h2>
          <button type="button" onClick={onClose} disabled={!dismissible} aria-label="Close dialog">
            ×
          </button>
        </div>
        {children}
      </dialog>
    </div>
  );
}

const TOAST_EVENT = "zekcap:toast";

/** Shows a short status message in the design's toast. */
export function zuiToast(text: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TOAST_EVENT, { detail: text }));
}

export function ZToast() {
  const [text, setText] = useState("");
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      setText(String((e as CustomEvent).detail ?? ""));
      setShown(true);
      clearTimeout(timer);
      timer = setTimeout(() => setShown(false), 3500);
    };
    window.addEventListener(TOAST_EVENT, on);
    return () => {
      window.removeEventListener(TOAST_EVENT, on);
      clearTimeout(timer);
    };
  }, []);
  return (
    <div id="toast" role="status" className={`toast ${shown ? "" : "hidden"}`}>
      {text}
    </div>
  );
}
