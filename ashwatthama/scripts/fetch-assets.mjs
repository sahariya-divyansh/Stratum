// Puts the face model and its WebAssembly runtime where the site can serve them.
// They are large and belong to Google (Apache-2.0), so they are fetched, not committed.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public/mediapipe');
const MODEL = {
  url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff',
};

await mkdir(join(out, 'wasm'), { recursive: true });
for (const f of ['vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm']) {
  await copyFile(join(root, 'node_modules/@mediapipe/tasks-vision/wasm', f), join(out, 'wasm', f));
}

const hash = (b) => createHash('sha256').update(b).digest('hex');
const file = join(out, 'face_landmarker.task');
const have = await readFile(file).catch(() => null);
if (!have || hash(have) !== MODEL.sha256) {
  const res = await fetch(MODEL.url);
  if (!res.ok) throw new Error(`Could not download the face model: HTTP ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  if (hash(body) !== MODEL.sha256) throw new Error('The face model does not match its checksum');
  await writeFile(file, body);
}
console.log('Face model ready');
