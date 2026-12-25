import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";
import { MANIFEST_FILE_NAME } from "./import/layout";
import type { EvalSample } from "./types";

/**
 * Local photos of imported samples: eval frame id → file, from the manifests `eval:bottle:import`
 * leaves in each take folder (`<dir>/<bottle>/<take>/`, or `<dir>/<bottle>/` without takes).
 */
export function indexFramesDir(dir: string): Map<number, string> {
  const files = new Map<number, string>();
  const visit = (folder: string, depth: number) => {
    const manifest = path.join(folder, MANIFEST_FILE_NAME);
    if (existsSync(manifest)) {
      const doc = JSON.parse(readFileSync(manifest, "utf8")) as {
        samples?: Array<{ frames?: Array<{ source?: string; frameId?: string }> }>;
      };
      for (const frame of (doc.samples ?? []).flatMap((sample) => sample.frames ?? [])) {
        if (frame.source && frame.frameId) files.set(Number(frame.frameId), path.join(folder, frame.source));
      }
    }
    if (depth === 0) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.isDirectory()) visit(path.join(folder, entry.name), depth - 1);
    }
  };
  visit(dir, 2);
  return files;
}

/** The samples whose every frame is a still photo in `files` (clips have no stored still to send). */
export function samplesInFramesDir(samples: EvalSample[], files: ReadonlyMap<number, string>): EvalSample[] {
  return samples.filter(
    (sample) => sample.frames.length > 0 && sample.frames.every((frame) => /\.(jpe?g|png|webp)$/i.test(files.get(frame.frameId) ?? ""))
  );
}

/** A local photo as the `data:` URL `capture/{id}/frame` takes. */
export function readLocalFrameDataUrl(files: ReadonlyMap<number, string>, frameId: number): string {
  const file = files.get(frameId);
  if (!file) throw new Error(`Frame ${frameId} is not in the frames folder`);
  const ext = path.extname(file).toLowerCase();
  const type = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  return `data:${type};base64,${readFileSync(file).toString("base64")}`;
}
