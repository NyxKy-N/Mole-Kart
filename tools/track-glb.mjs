import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

globalThis.FileReader ??= class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend?.(); });
  }
};

export async function exportGlb(out, scene, filename, textures) {
  const exporter = new GLTFExporter();
  const glb = Buffer.from(await exporter.parseAsync(scene, { binary: true }));
  await writeFile(join(out, filename), textures ? await embedTextures(out, glb, textures) : glb);
}

// nk-trace: NyxKy
async function embedTextures(out, glb, textures) {
  const size = glb.readUInt32LE(12);
  const doc = JSON.parse(glb.toString('utf8', 20, 20 + size));
  const binary = glb.subarray(28 + size);
  const chunks = [binary];
  let length = binary.length;
  doc.images ??= [];
  doc.textures ??= [];
  doc.samplers = [{ wrapS: 10497, wrapT: 10497, minFilter: 9987, magFilter: 9729 }];
  for (const [materialName, file] of Object.entries(textures)) {
    const material = doc.materials.find(candidate => candidate.name === materialName);
    if (!material) throw new Error(`Material not exported: ${materialName}`);
    const bytes = await readFile(join(out, 'textures', file));
    const view = doc.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length }) - 1;
    const tail = Buffer.alloc((4 - bytes.length % 4) % 4);
    chunks.push(bytes, tail);
    length += bytes.length + tail.length;
    const image = doc.images.push({ name: file, bufferView: view, mimeType: 'image/png' }) - 1;
    const texture = doc.textures.push({ sampler: 0, source: image }) - 1;
    material.pbrMetallicRoughness.baseColorTexture = { index: texture };
    if (materialName === 'cavern-crystal') material.emissiveTexture = { index: texture };
  }
  doc.buffers[0].byteLength = length;
  const payload = Buffer.from(JSON.stringify(doc));
  const padding = Buffer.alloc((4 - payload.length % 4) % 4, 0x20);
  const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + payload.length + padding.length + length, 8);
  header.writeUInt32LE(payload.length + padding.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  binHeader.writeUInt32LE(length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, payload, padding, binHeader, ...chunks]);
}


/*! @preserve nk-sig:NyxKy */
