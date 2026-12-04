import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ErrorBoundary, { AppCrash } from "./components/ErrorBoundary";
import { ThemeProvider } from "./ui/ThemeProvider";
import { ObsidianBoot } from "./ui/ObsidianShell";
import LightField from "./fx/LightField";
import { installInteraction } from "./fx/interaction";
import "./entry-app.css";

installInteraction();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      <LightField />
      <ErrorBoundary name="app" fallback={error => <AppCrash error={error} />}>
        <App />
      </ErrorBoundary>
      <ObsidianBoot />
    </ThemeProvider>
  </React.StrictMode>
);
