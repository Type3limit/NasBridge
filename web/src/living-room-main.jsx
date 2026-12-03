import React from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "./ui/ThemeProvider";
import LivingRoomPage from "./LivingRoomPage.jsx";
import "./entry-living-room.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider>
      {/* The still light field: no WebGL behind a playing video. */}
      <div className="lightField static" aria-hidden="true" />
      <LivingRoomPage />
    </ThemeProvider>
  </React.StrictMode>
);
