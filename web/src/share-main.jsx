import React from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "./ui/ThemeProvider";
import LightField from "./fx/LightField";
import { installInteraction } from "./fx/interaction";
import SharePage from "./SharePage.jsx";
import "./entry-share.css";

installInteraction();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      <LightField />
      <SharePage />
    </ThemeProvider>
  </React.StrictMode>
);
