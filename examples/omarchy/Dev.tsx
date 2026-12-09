/**
 * For tests: pictures of the screen on request, so a headless run can be looked at.
 *
 * With OMARCHY_SHOTS naming a directory, a file made there asks for pictures:
 *
 *   shoot-NAME            one picture, NAME.png
 *   burst-NAME-COUNT-MS   COUNT pictures MS apart, NAME-00.png, NAME-01.png, …:
 *                         the frames of a motion
 *
 * The request is removed once its pictures are written. tests/headless.sh's
 * drive files ask with `spawn touch "$OMARCHY_SHOTS/shoot-desk"`. Without the
 * variable this is nothing.
 */

import { existsSync, mkdirSync, readdirSync, unlinkSync, watch } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { useEffect } from "react";
import { encodePng, screenshot, useOutputs } from "proscenium";
import { isSessionLocked } from "./Lock.js";

const directory = process.env.OMARCHY_SHOTS;
const SAFE_SHOT_NAME = /^[A-Za-z0-9._-]+$/;
const MAX_BURST_COUNT = 60;

export function DevShots() {
  const output = useOutputs()[0]?.name;

  useEffect(() => {
    if (!directory || !output) return;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const taking = new Set<string>();

    async function shoot(name: string) {
      if (!SAFE_SHOT_NAME.test(name) || isSessionLocked()) return;
      await writeFile(join(directory!, `${name}.png`), await encodePng(await screenshot({ output })), { mode: 0o600 });
    }

    async function take(request: string) {
      if (taking.has(request)) return;
      taking.add(request);
      try {
        if (isSessionLocked()) return;
        const burst = /^burst-([A-Za-z0-9._-]+)-(\d+)-(\d+)$/.exec(request);
        if (burst) {
          const [, name, rawCount, rawApart] = burst;
          const count = Math.min(MAX_BURST_COUNT, Math.max(1, Number(rawCount)));
          const apart = Math.min(5000, Math.max(10, Number(rawApart)));
          const shots: { shot: ReturnType<typeof screenshot>; file: string }[] = [];
          const started = performance.now();
          for (let frame = 0; frame < count; frame++) {
            if (isSessionLocked()) break;
            const due = started + frame * apart;
            const wait = due - performance.now();
            if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
            // The pixels are read now and encoded once the burst is over, so encoding takes no time from the world
            // while the motion it pictures plays.
            const stamp = Math.round(performance.now() - started);
            shots.push({ shot: screenshot({ output }), file: `${name}-${String(frame).padStart(2, "0")}-${stamp}ms.png` });
          }
          for (const { shot, file } of shots) await writeFile(join(directory!, file), await encodePng(await shot), { mode: 0o600 });
        } else if (request.startsWith("shoot-")) {
          await shoot(request.slice("shoot-".length));
        }
      } catch (error) {
        console.error(`[omarchy] picture ${request}: ${(error as Error).message}`);
      } finally {
        taking.delete(request);
        try {
          unlinkSync(join(directory!, request));
        } catch {
          // Already gone.
        }
      }
    }

    const scan = () => {
      for (const name of readdirSync(directory)) {
        if ((name.startsWith("shoot-") || name.startsWith("burst-")) && existsSync(join(directory, name))) void take(name);
      }
    };
    const watcher = watch(directory, scan);
    scan();
    return () => watcher.close();
  }, [output]);

  return null;
}
