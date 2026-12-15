import { describeBoard } from "../core/describe.ts";
import type { BoardDocument } from "../core/model.ts";
import type { MiradorBridge } from "../mirador/api.ts";

declare global {
  interface Window {
    mirador: MiradorBridge<BoardDocument>;
  }
}

/** Until the board's canvas comes, the view shows the board as the agent reads it. */
function showBoard(root: HTMLElement) {
  const heading = document.createElement("h1");
  const notice = document.createElement("p");
  const text = document.createElement("pre");
  notice.textContent = "Blueprint's canvas is on its way; for now the board shows as the agent reads it.";
  root.replaceChildren(heading, notice, text);
  window.mirador.onState((state) => {
    heading.textContent = state.file ?? "Blueprint";
    text.textContent = state.problem ?? describeBoard(state.document);
  });
}

const style = document.createElement("style");
style.textContent = `
  body { margin: 0; padding: 16px; font: 14px/1.4 system-ui, sans-serif; color: light-dark(#1c1c1e, #ececee); background: light-dark(#ffffff, #111214); color-scheme: light dark; }
  h1 { font-size: 16px; margin: 0 0 4px; }
  p { margin: 0 0 12px; opacity: 0.7; }
  pre { white-space: pre-wrap; font: 12px/1.5 ui-monospace, monospace; }
`;
document.head.append(style);
showBoard(document.body);
