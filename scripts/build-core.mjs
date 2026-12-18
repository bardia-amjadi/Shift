#!/usr/bin/env node
// Publishes the Core Engine as a self-contained single-file executable and places it where Tauri expects
// sidecars: app/src-tauri/binaries/shift-core-<rust-target-triple>[.exe]
// Usage: node scripts/build-core.mjs   (requires the .NET 8 SDK and Rust on PATH)
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const hostLine = execFileSync("rustc", ["-vV"], { encoding: "utf8" })
  .split("\n")
  .find((l) => l.startsWith("host:"));
if (!hostLine) throw new Error("Could not determine Rust host triple from `rustc -vV`.");
const triple = hostLine.slice(5).trim();

const rids = {
  "x86_64-pc-windows-msvc": "win-x64",
  "aarch64-pc-windows-msvc": "win-arm64",
  "x86_64-unknown-linux-gnu": "linux-x64",
  "aarch64-unknown-linux-gnu": "linux-arm64",
  "x86_64-apple-darwin": "osx-x64",
  "aarch64-apple-darwin": "osx-arm64",
};
const rid = rids[triple];
if (!rid) throw new Error(`Unsupported target triple: ${triple}`);

const exe = triple.includes("windows") ? ".exe" : "";
const out = join(root, "core", "out", rid);
rmSync(out, { recursive: true, force: true });

console.log(`Publishing Core Engine for ${rid}…`);
execFileSync(
  "dotnet",
  [
    "publish", join(root, "core", "src", "Shift.Core.Host"),
    "-c", "Release", "-r", rid, "--self-contained",
    "-p:PublishSingleFile=true", "-p:IncludeNativeLibrariesForSelfExtract=true",
    "-o", out,
  ],
  { stdio: "inherit" },
);

const built = join(out, `shift-core${exe}`);
if (!existsSync(built)) throw new Error(`Expected ${built} after publish.`);

const dest = join(root, "app", "src-tauri", "binaries");
mkdirSync(dest, { recursive: true });
const target = join(dest, `shift-core-${triple}${exe}`);
copyFileSync(built, target);
console.log(`Sidecar ready: ${target}`);
