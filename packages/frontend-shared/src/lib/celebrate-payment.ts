// @ts-ignore
import confetti from "canvas-confetti";
import { toast } from "sonner";

/** Confetti and a toast: a payment has just gone through. */
export function celebratePayment(title: string, description?: string | null) {
  confetti({
    particleCount: 140,
    spread: 75,
    origin: { y: 0.6 },
    ticks: 250,
    gravity: 0.8,
    scalar: 1.1,
    colors: ["#10b981", "#14b8a6", "#06b6d4", "#34d399"],
  });

  toast(title, {
    duration: 5000,
    className:
      "border border-emerald-500/60 bg-background/95 text-foreground shadow-lg backdrop-blur-md",
    description,
  });
}
