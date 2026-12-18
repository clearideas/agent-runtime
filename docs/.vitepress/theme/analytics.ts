import type { Router } from "vitepress";

export const initializeDocumentationAnalytics = async (
  router: Router,
): Promise<void> => {
  const siteKey = import.meta.env.VITE_ANALYTICS_SITE_KEY || "ci-docs";
  if (
    window.location.hostname !== "agent-runtime.clearideas.com" &&
    !import.meta.env.VITE_ANALYTICS_SITE_KEY
  )
    return;

  const { initBrowserAnalytics } =
    await import("@clearideas/consent-analytics/browser");
  const analytics = initBrowserAnalytics(
    {
      apiBaseUrl:
        import.meta.env.VITE_ANALYTICS_API_BASE_URL ||
        "https://api.clearideas.com",
      siteKey,
      websiteBaseUrl: "https://clearideas.com/",
      chatEnabled: false,
      consent: {
        measurementPolicy: "ci-docs-2026-12-18",
        trackingWithoutConsent: "none",
      },
      banner: {
        injectStyles: false,
        title: "Documentation statistics",
        message:
          "We use your IP address to check regional rules. In most US states, leaving without choosing may record a page view and state. Reject to stop this. If you accept, we measure documentation visits and may estimate your state, province and city.",
        privacyPolicyUrl: "https://clearideas.com/privacy",
      },
    },
    { routeChanges: "manual" },
  );
  const previous = router.onAfterRouteChange;
  router.onAfterRouteChange = async (to) => {
    await previous?.(to);
    analytics.notifyRouteChange();
  };
  window.addEventListener("pagehide", () => analytics.flush());
};
