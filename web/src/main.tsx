import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/instrument-sans";
import "./styles.css";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(<BrowserRouter><App /></BrowserRouter>);
