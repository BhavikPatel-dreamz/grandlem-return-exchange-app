import { useEffect, useRef } from "react";
import { useFetchers, useNavigation } from "react-router";

const PENDING_ATTR = "data-submit-pending";

/**
 * Gives every admin form a loading state without touching each button:
 * the button that submitted a form shows a spinner and ignores clicks until
 * the save (page action or fetcher) has finished.
 */
export function SubmitPending() {
  const navigation = useNavigation();
  const fetchers = useFetchers();
  const busy = navigation.state !== "idle" || fetchers.some((f) => f.state !== "idle");
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    const clear = () => {
      document.querySelectorAll(`[${PENDING_ATTR}]`).forEach((el) => {
        el.removeAttribute(PENDING_ATTR);
        el.removeAttribute("aria-busy");
      });
    };
    const onSubmit = (event: SubmitEvent) => {
      const button = event.submitter;
      if (!(button instanceof HTMLElement)) return;
      // Buttons that render their own spinner opt out.
      if (button.hasAttribute("data-own-pending")) return;
      // Not disabled: a disabled submitter would drop its name/value from the form data.
      button.setAttribute(PENDING_ATTR, "true");
      button.setAttribute("aria-busy", "true");
      // If no submission actually started (e.g. the form cancelled it), don't leave the spinner on.
      window.setTimeout(() => {
        if (!busyRef.current) clear();
      }, 1500);
    };
    document.addEventListener("submit", onSubmit);
    return () => document.removeEventListener("submit", onSubmit);
  }, []);

  useEffect(() => {
    if (!busy) {
      document.querySelectorAll(`[${PENDING_ATTR}]`).forEach((el) => {
        el.removeAttribute(PENDING_ATTR);
        el.removeAttribute("aria-busy");
      });
    }
  }, [busy]);

  return null;
}
