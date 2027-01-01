/**
 * Node.js Blender CLI bridge for exporting `.blend` files from glTF 2.0 (`.glb`) bytes.
 * Used only by CLI/MCP entrypoints in `bin/`; never imported by edge/browser bundles in `lib/`.
 */

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Convert `.glb` bytes into a `.blend` file using a local Blender executable. */
export async function writeBlendFromGlbBytes(glbBytes, outPath) {
  // Resolve the folder on disk, as the --root check does: path.resolve would collapse a ".."
  // after a symlinked folder on paper and save somewhere else.
  await mkdir(dirname(outPath), { recursive: true });
  const absOut = join(await realpath(dirname(outPath)), basename(outPath));

  const tmpDir = await mkdtemp(join(tmpdir(), "sculta_blend_"));
  const tmpGlb = join(tmpDir, "scene.glb");
  await writeFile(tmpGlb, glbBytes);

  const py =
    "import os, bpy; bpy.ops.wm.read_factory_settings(use_empty=True); " +
    "bpy.ops.import_scene.gltf(filepath=os.environ['SCULTA_BLEND_IN']); " +
    "bpy.ops.wm.save_as_mainfile(filepath=os.environ['SCULTA_BLEND_OUT'])";

  const envBin = process.env.BLENDER_BIN?.trim();
  const candidates = envBin
    ? [envBin]
    : process.platform === "darwin"
      ? ["blender", "/Applications/Blender.app/Contents/MacOS/Blender"]
      : ["blender"];

  const timeoutMs = Math.min(
    600_000,
    Math.max(5_000, Number(process.env.BLENDER_TIMEOUT_SECS || 60) * 1000 || 60_000)
  );
  try {
    for (const bin of candidates) {
      try {
        await execFileAsync(bin, ["--background", "--factory-startup", "--python-expr", py], {
          timeout: timeoutMs,
          env: {
            ...process.env,
            SCULTA_BLEND_IN: tmpGlb,
            SCULTA_BLEND_OUT: absOut,
          },
        });
        return;
      } catch (err) {
        if (err && err.code === "ENOENT") {
          continue;
        }
        if (err && err.killed) {
          throw new Error(`Blender .blend export timed out after ${Math.round(timeoutMs / 1000)}s (${bin})`);
        }
        const detail = (err?.stderr || err?.stdout || err?.message || String(err)).trim();
        throw new Error(`Blender .blend export failed (${bin}): ${detail}`);
      }
    }
    throw new Error(
      `Blender executable not found for .blend export (tried: ${candidates.join(", ")}; ` +
        `install Blender or set BLENDER_BIN=/path/to/blender)`
    );
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
