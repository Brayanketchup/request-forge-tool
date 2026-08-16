import { cp, mkdir, rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await mkdir("dist/panel", { recursive: true });
await cp("src/manifest.json", "dist/manifest.json");
await cp("src/panel/panel.html", "dist/panel/panel.html");
await cp("src/panel/panel.css", "dist/panel/panel.css");
