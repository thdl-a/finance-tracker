import { readFileSync } from "node:fs";
import path from "node:path";

/** Read a synthetic CSV fixture from this directory. */
export const fixture = (name: string): string => readFileSync(path.join(import.meta.dirname, name), "utf8");
