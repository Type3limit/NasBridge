import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { FluentProvider, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import { switchTheme } from "../fx/themeTransition";

const ThemeContext = createContext(null);
const THEME_KEY = "nas_ui_theme";
function initialTheme() {
  try { return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"; }
  catch { return "dark"; }
}

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState(initialTheme);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = mode;
    document.documentElement.style.colorScheme = mode;
    try { localStorage.setItem(THEME_KEY, mode); } catch { /* private storage */ }
  }, [mode]);
  useEffect(() => {
    const sync = event => {
      if (event.key === THEME_KEY) setMode(event.newValue === "light" ? "light" : "dark");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  // Obsidian: amber signal light on dark glass (tactical-tokens.css holds the
  // same palette for plain CSS). Neutral backgrounds are translucent so Fluent
  // buttons and inputs read as glass; the listbox gets an opaque, blurred
  // surface in ui/obsidian-base.css because it floats over content.
  const theme = useMemo(() => {
    const dark = mode === "dark";
    const brand = dark ? "#ffb347" : "#a85a00";
    const sans = '"Instrument Sans", "HarmonyOS Sans SC", "MiSans", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif';
    return {
      ...(dark ? webDarkTheme : webLightTheme),
      colorBrandBackground: "#ffb347",
      colorBrandBackgroundHover: "#ffc46b",
      colorBrandBackgroundPressed: "#f0982a",
      colorBrandBackgroundSelected: "#ffb347",
      colorNeutralForegroundOnBrand: "#1a1206",
      colorBrandForeground1: brand,
      colorBrandForeground2: brand,
      colorBrandForegroundLink: brand,
      colorBrandForegroundLinkHover: dark ? "#ffc46b" : "#8a4a00",
      colorBrandStroke1: brand,
      colorBrandStroke2: dark ? "rgba(255, 179, 71, .38)" : "rgba(168, 90, 0, .32)",
      colorBrandBackground2: dark ? "rgba(255, 179, 71, .14)" : "rgba(255, 163, 40, .16)",
      colorCompoundBrandStroke: brand,
      colorCompoundBrandStrokeHover: brand,
      colorNeutralBackground1: dark ? "rgba(30, 32, 46, .62)" : "rgba(255, 255, 255, .66)",
      colorNeutralBackground2: dark ? "rgba(26, 28, 40, .5)" : "rgba(255, 255, 255, .5)",
      colorNeutralBackground3: dark ? "rgba(36, 38, 54, .56)" : "rgba(238, 239, 244, .7)",
      colorNeutralBackground1Hover: dark ? "rgba(48, 50, 70, .7)" : "rgba(255, 255, 255, .86)",
      colorNeutralBackground1Pressed: dark ? "rgba(24, 26, 38, .8)" : "rgba(230, 231, 238, .9)",
      colorNeutralBackground1Selected: dark ? "rgba(48, 50, 70, .8)" : "rgba(255, 255, 255, .92)",
      colorSubtleBackgroundHover: dark ? "rgba(255, 255, 255, .07)" : "rgba(18, 20, 40, .05)",
      colorSubtleBackgroundPressed: dark ? "rgba(255, 255, 255, .04)" : "rgba(18, 20, 40, .08)",
      colorTransparentBackgroundHover: dark ? "rgba(255, 255, 255, .07)" : "rgba(18, 20, 40, .05)",
      colorNeutralForeground1: dark ? "#eef0f7" : "#12131a",
      colorNeutralForeground2: dark ? "#a8acbf" : "#4a4d5c",
      colorNeutralForeground3: dark ? "#7d8297" : "#636779",
      colorNeutralForegroundStaticInverted: dark ? "#a8acbf" : "#4a4d5c",
      colorNeutralStroke1: dark ? "rgba(255, 255, 255, .14)" : "rgba(18, 20, 40, .16)",
      colorNeutralStroke1Hover: dark ? "rgba(255, 255, 255, .24)" : "rgba(18, 20, 40, .26)",
      colorNeutralStroke2: dark ? "rgba(255, 255, 255, .08)" : "rgba(18, 20, 40, .09)",
      colorNeutralStrokeAccessible: dark ? "rgba(255, 255, 255, .34)" : "rgba(18, 20, 40, .42)",
      borderRadiusSmall: "8px", borderRadiusMedium: "12px", borderRadiusLarge: "16px",
      borderRadiusXLarge: "22px", fontFamilyBase: sans, fontFamilyNumeric: sans
    };
  }, [mode]);
  return (
    <ThemeContext.Provider value={{ mode, toggle: () => setMode(value => value === "dark" ? "light" : "dark") }}>
      <FluentProvider theme={theme} className="industrialProvider">{children}</FluentProvider>
    </ThemeContext.Provider>
  );
}

export function ThemeSwitch({ compact = false }) {
  const { mode, toggle } = useContext(ThemeContext);
  return (
    <button type="button" className={`themeSwitch${compact ? " compact" : ""}`} onClick={event => switchTheme(toggle, event.currentTarget)}
      aria-label={mode === "dark" ? "切换浅色主题" : "切换深色主题"} title={mode === "dark" ? "切换浅色主题" : "切换深色主题"}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        {mode === "dark" ? <><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></> : <path d="M20 15.5A8.5 8.5 0 0 1 8.5 4 8.5 8.5 0 1 0 20 15.5Z"/>}
      </svg>
      {!compact && <span>{mode === "dark" ? "浅色模式" : "深色模式"}</span>}
    </button>
  );
}
