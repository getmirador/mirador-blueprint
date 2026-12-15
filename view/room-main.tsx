import { createRoot } from "react-dom/client";
import { RoomApp, type RoomBridge } from "./RoomApp.tsx";
import css from "./styles.css" with { type: "text" };

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);

const root = document.getElementById("root") ?? document.body.appendChild(document.createElement("div"));
root.id = "root";
createRoot(root).render(<RoomApp mirador={(window as unknown as { mirador: RoomBridge }).mirador} />);
