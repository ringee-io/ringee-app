"use client";

import { create } from "zustand";
import type { ApiClient } from "../lib/api";

interface OrganizationCreationState {
  /** An Organization plan is paid for and still has no organization. */
  hasPlan: boolean;
  /** Asks the API. Rejects when it cannot be read; the last answer stays. */
  loadPlan: (api: ApiClient) => Promise<boolean>;
  /** The dialog, mounted once in the dashboard shell. */
  dialogOpen: boolean;
  /** Where the organization opens once it is created. */
  afterCreateUrl: string;
  openDialog: (afterCreateUrl?: string) => void;
  closeDialog: () => void;
}

// Surfaces that mount together ask together, and an answer that left earlier
// can never land on top of a newer one.
let pending: Promise<boolean> | null = null;

/**
 * Creating an organization, from anywhere in the dashboard.
 *
 * The plan is shared because it arrives by webhook, sometimes after its buyer
 * is back from Stripe: whoever sees it arrive tells the workspace switcher,
 * which would otherwise go on selling a plan that is already paid for.
 */
export const useOrganizationCreationStore = create<OrganizationCreationState>()(
  (set) => ({
    hasPlan: false,
    loadPlan: (api) => {
      pending ??= api
        .get<{ hasAvailable: boolean }>("/subscriptions/available")
        .then(({ hasAvailable }) => {
          set({ hasPlan: hasAvailable });
          return hasAvailable;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    dialogOpen: false,
    afterCreateUrl: "/dashboard/call",
    openDialog: (afterCreateUrl = "/dashboard/call") =>
      set({ dialogOpen: true, afterCreateUrl }),
    closeDialog: () => set({ dialogOpen: false }),
  }),
);
