import { readdirSync, statSync } from "node:fs";
import path from "node:path";

/*
 * The 3D hero's files (model, baked light, ground maps) are cached by browsers for a week (next.config.ts).
 * A version tag from their newest modification time goes on every address, so each rebuild reaches visitors at once.
 */
const DIR = "/hero/v2/";

export function heroModelUrl(): string {
  let v = 0;
  try {
    const dir = path.join(process.cwd(), "public", DIR);
    for (const f of readdirSync(dir)) v = Math.max(v, statSync(path.join(dir, f)).mtimeMs);
  } catch {
    // no folder (unusual build layout): fall back to the plain address
  }
  return `${DIR}golden-square.glb${v ? `?v=${Math.round(v / 1000).toString(36)}` : ""}`;
}
