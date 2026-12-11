import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/manrope";
import "./styles/tokens.css";
import "./index.css";
import "./styles/shell.css";
import "./styles/phase2.css";
import "./styles/phase3.css";
import "./styles/partb.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);
