import { createRoot } from "react-dom/client";
import { LyricsModule } from "../modules/lyrics/LyricsModule";
import { setupSettingsSync } from "../lib/sync";
import "../styles/base.css";

document.body.dataset.module = "lyrics";

void setupSettingsSync("lyrics").then(() => {
  createRoot(document.getElementById("root")!).render(<LyricsModule />);
});
