"use client";

import { useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { celebratePayment } from "../lib/celebrate-payment";
import { useAnalytics } from "./use.analytics";
import { usePathname } from "next/navigation";

export function useCongrats() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { trackCreditPurchase, trackNumberPurchase } = useAnalytics();

  useEffect(() => {
    const paymentStatus = searchParams.get("payment");
    if (!paymentStatus) return;
    // Not credit: `useOrganizationPurchaseReturn` announces the Organization
    // plan and opens the step that follows it.
    if (searchParams.get("purchase") === "organization") return;

    if (paymentStatus === "success") {
      celebratePayment("Payment Successful 🎉", searchParams.get("msg"));

      const tab = searchParams.get("tab");
      const amount = Number(searchParams.get("amount")) || 0;

      if (tab === "my-numbers") {
        trackNumberPurchase(searchParams.get("numberId") || "", amount);
      } else {
        trackCreditPurchase(amount);
      }
    }

    const params = new URLSearchParams(searchParams.toString());
    params.delete("payment");
    params.delete("msg");
    const cleanUrl = `${window.location.pathname}${
      params.toString() ? `?${params.toString()}` : ""
    }`;
    router.replace(cleanUrl);

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
}
