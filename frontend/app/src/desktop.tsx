import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ForgeHome } from "./routes/index";
import "./styles.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ForgeHome />
    </StrictMode>,
  );
}
