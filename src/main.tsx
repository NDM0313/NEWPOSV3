  import { createRoot } from "react-dom/client";
  import "./styles/index.css";

  // Register PWA service worker only when supported; ignore errors (e.g. user denied permission)
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    import("virtual:pwa-register")
      .then(({ registerSW }) =>
        registerSW({ immediate: true, onRegisterError: () => {} })
      )
      .catch(() => {});
  }

  const demoPath = window.location.pathname;
  const root = createRoot(document.getElementById("root")!);
  if (demoPath === "/demo/stock-report" || demoPath.startsWith("/demo/stock-report/")) {
    void import("./app/components/reports/StockReportDemoPage.tsx").then(({ StockReportDemoPage }) => {
      root.render(<StockReportDemoPage />);
    });
  } else {
    void import("./app/App.tsx").then(({ default: App }) => {
      root.render(<App />);
    });
  }
  