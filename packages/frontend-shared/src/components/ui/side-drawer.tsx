"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../lib/utils";

/** How long the right-edge panel takes to slide out: `duration-200` below. */
const DRAWER_EXIT_MS = 200;

/**
 * What the right edge shows, kept on screen while it slides out: `value`
 * while there is one; once it is gone, the last one, with `leaving` set,
 * for as long as the exit lasts; then nothing. Going from one value to
 * another is not an exit: the panel stays and its content changes in place.
 */
export function useDrawerExit<T>(value: T | null): {
  shown: T | null;
  leaving: boolean;
} {
  const open = value !== null;
  const last = useRef(value);
  useEffect(() => {
    if (value !== null) last.current = value;
  });
  const [wasOpen, setWasOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setLeaving(false), DRAWER_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  if (open) return { shown: value, leaving: false };
  return { shown: leaving ? last.current : null, leaving };
}

/**
 * The panel on the right, full height, with no veil: what is behind it stays
 * in view and usable (Meetings' week, the Activities and Callbacks lists).
 * Rendered on the body so a scroll container cannot clip it, under dialogs
 * (z-50). It slides in from the edge and back out; while it leaves, what it
 * still shows is a picture — `inert`, so a stale button cannot be pressed.
 * Reduced motion fades instead. `className` sets another width.
 */
export function DrawerEdge({
  leaving,
  className,
  children,
}: {
  leaving: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => setMounted(true), []);

  // Focus goes back to what had it when the panel opened — the row, the
  // button — once it closes, unless the person has since put it elsewhere.
  // No trap: the page behind stays usable while it is open.
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const active = document.activeElement;
    const inside = !!active && !!panel.current?.contains(active);
    if (!leaving) {
      if (!inside) opener.current = active;
      return;
    }
    const back = opener.current;
    if (
      back instanceof HTMLElement &&
      back.isConnected &&
      (inside || !active || active === document.body)
    )
      back.focus();
  }, [leaving]);

  // While it holds the edge, toasts move to its left (`globals.css`) rather
  // than cover its footer: it says how wide it is on <body>.
  useEffect(() => {
    if (!mounted || leaving) return;
    const body = document.body;
    body.style.setProperty(
      "--right-drawer-width",
      `${panel.current?.offsetWidth ?? 0}px`,
    );
    body.dataset.rightDrawer = "open";
    return () => {
      delete body.dataset.rightDrawer;
      body.style.removeProperty("--right-drawer-width");
    };
  }, [mounted, leaving]);

  if (!mounted) return null;
  return createPortal(
    <aside
      ref={panel}
      inert={leaving}
      className={cn(
        "bg-card fixed inset-y-0 right-0 z-40 flex w-[460px] max-w-full flex-col border-l text-base",
        // Light: a soft lift off the grid. Dark: a deep one, or it vanishes.
        "shadow-[-2px_0_8px_rgb(15_23_42/0.04),-16px_0_40px_-12px_rgb(15_23_42/0.12)] dark:shadow-[-18px_0_48px_rgba(0,0,0,0.5)]",
        leaving
          ? "animate-out slide-out-to-right fill-mode-forwards motion-reduce:fade-out motion-reduce:slide-out-to-right-0 duration-200 ease-in"
          : "animate-in slide-in-from-right motion-reduce:fade-in motion-reduce:slide-in-from-right-0 duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
        className,
      )}
    >
      {children}
    </aside>,
    document.body,
  );
}

/** One drawer's content inside `DrawerEdge`: the dialog it names. */
export function SideDrawer({
  labelledBy,
  children,
}: {
  labelledBy: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-labelledby={labelledBy}
      className="flex min-h-0 flex-1 flex-col"
    >
      {children}
    </div>
  );
}
