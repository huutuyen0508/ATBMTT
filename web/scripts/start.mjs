import { cpSync } from "node:fs";

cpSync(new URL("../.next/static", import.meta.url),
  new URL("../.next/standalone/.next/static", import.meta.url), { recursive: true });
await import("../.next/standalone/server.js");
