import { createRoot } from "react-dom/client";
import type { BoardDocument } from "../core/model.ts";
import type { MiradorBridge } from "../mirador/api.ts";
import { App } from "./App.tsx";
import css from "./styles.css" with { type: "text" };

declare global {
  interface Window {
    mirador: MiradorBridge<BoardDocument>;
  }
}

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const root = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
root.id = "root";
createRoot(root).render(<App mirador={window.mirador} />);
