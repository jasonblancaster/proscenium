// Cover art as a file the compositor can load: a player's own file as it is,
// a web address downloaded once into the runtime directory.

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { useEffect, useState } from "react";

const directory = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "proscenium-persona-art");
const downloads = new Map<string, Promise<string | null>>();
const MAX_ART_BYTES = 10 * 1024 * 1024;

function isSafeArtUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return false;
  const ip = isIP(host);
  if (ip === 4) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
        (a === 172 && b! >= 16 && b! <= 31) || (a === 192 && b === 168)) return false;
  } else if (ip === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") ||
        host.startsWith("fe80:") || host.startsWith("::ffff:")) return false;
  }
  return true;
}

function download(url: string): Promise<string | null> {
  if (!isSafeArtUrl(url)) return Promise.resolve(null);
  let pending = downloads.get(url);
  if (!pending) {
    pending = (async () => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "error" });
        if (!response.ok || !response.body) return null;
        const declared = Number(response.headers.get("content-length") ?? "0");
        if (Number.isFinite(declared) && declared > MAX_ART_BYTES) return null;
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_ART_BYTES) {
            await reader.cancel();
            return null;
          }
          chunks.push(value);
        }
        const path = join(directory, createHash("sha256").update(url).digest("hex").slice(0, 16));
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeFile(path, Buffer.concat(chunks), { mode: 0o600 });
        return path;
      } catch {
        return null;
      }
    })();
    downloads.set(url, pending);
  }
  return pending;
}

/** The file for ART, a file:// or https:// URL; null while it downloads, or without art. */
export function useArt(art: string): string | null {
  const local = art.startsWith("file://") ? fileURLToPath(art) : null;
  const [fetched, setFetched] = useState<{ url: string; path: string | null } | null>(null);
  useEffect(() => {
    if (!art.startsWith("https://")) return;
    let current = true;
    void download(art).then((path) => current && setFetched({ url: art, path }));
    return () => {
      current = false;
    };
  }, [art]);
  return local ?? (fetched?.url === art ? fetched.path : null);
}
