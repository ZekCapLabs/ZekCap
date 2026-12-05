"use client";

import React, { useEffect, useRef, useState } from "react";

/** The design's modal dialog (native <dialog>, so focus trap and Escape come from the browser). */
export function ZDialog({
  open,
  title,
  onClose,
  children,
  id = "modal",
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  id?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      id={id}
      ref={ref}
      aria-labelledby={`${id}-title`}
      data-lenis-prevent=""
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <>
          <div className="dialoghead">
            <h2 id={`${id}-title`}>{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close dialog">
              ×
            </button>
          </div>
          {children}
        </>
      )}
    </dialog>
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
