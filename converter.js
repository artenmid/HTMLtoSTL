(function (global) {
  'use strict';

  const CTMRef = typeof require === 'function' ? require('./ctm') : global.CTM;
  const ZipRef = typeof require === 'function' ? require('./zip') : global.ExocadZip;
  const CTM = CTMRef;
  const { makeZip } = ZipRef;

  function extractBase64SceneFromHtml(html) {
    const matches = [...html.matchAll(/DentalWebGL\.m_Data\s*=\s*\{\s*"data"\s*:\s*"([^"]+)"\s*\}/g)];
    const realMatches = matches.map((m) => m[1]).filter((value) => value && value !== '(.*?)' && value.length > 100);
    if (!realMatches.length) {
      throw new Error('Не найден embedded-блок DentalWebGL.m_Data. Возможно, HTML защищён паролем или данные подгружаются извне.');
    }
    return realMatches[realMatches.length - 1];
  }

  function base64ToUint8Array(base64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(base64, 'base64'));
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decodeSceneBufferFromHtml(html) {
    return base64ToUint8Array(extractBase64SceneFromHtml(html));
  }

  function asciiAt(bytes, offset, len) {
    let out = '';
    for (let i = 0; i < len; i++) out += String.fromCharCode(bytes[offset + i]);
    return out;
  }

  function readInt32LE(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getInt32(0, true);
  }

  function findOpenCtmOffsets(bytes) {
    const offsets = [];
    for (let i = 0; i <= bytes.length - 4; i++) {
      if (bytes[i] !== 79 || bytes[i + 1] !== 67 || bytes[i + 2] !== 84 || bytes[i + 3] !== 77) continue; // OCTM
      const hasEnoughHeader = i + 36 <= bytes.length;
      const version = hasEnoughHeader ? readInt32LE(bytes, i + 4) : 0;
      const method = hasEnoughHeader ? asciiAt(bytes, i + 8, 3) : '';
      if (version >= 1 && version <= 10 && (method === 'MG1' || method === 'MG2' || method === 'RAW')) offsets.push(i);
    }
    return offsets;
  }

  function decodeCtmMesh(sceneBytes, offset) {
    const stream = new CTM.Stream(sceneBytes.subarray(offset));
    const file = new CTM.File(stream);
    return {
      offset,
      streamBytesRead: stream.offset,
      vertexCount: file.header.vertexCount,
      triangleCount: file.header.triangleCount,
      vertices: file.body.vertices,
      indices: file.body.indices,
    };
  }

  function writeBinaryStl(vertices, indices) {
    const triangleCount = Math.floor(indices.length / 3);
    const bytes = new Uint8Array(84 + triangleCount * 50);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(80, triangleCount, true);

    function vertex(indexPosition) {
      const index = indices[indexPosition] * 3;
      return [vertices[index], vertices[index + 1], vertices[index + 2]];
    }
    function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
    function normalize(v) { const len = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / len, v[1] / len, v[2] / len]; }

    let offset = 84;
    for (let t = 0; t < triangleCount; t++) {
      const v0 = vertex(t * 3);
      const v1 = vertex(t * 3 + 1);
      const v2 = vertex(t * 3 + 2);
      const normal = normalize(cross(sub(v1, v0), sub(v2, v0)));
      for (const value of normal) { dv.setFloat32(offset, value, true); offset += 4; }
      for (const v of [v0, v1, v2]) for (const value of v) { dv.setFloat32(offset, value, true); offset += 4; }
      dv.setUint16(offset, 0, true); offset += 2;
    }
    return bytes;
  }

  async function readFileAsText(file) {
    if (typeof file.text === 'function') return await file.text();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(file);
    });
  }

  function convertHtmlTextToZip(html, options = {}) {
    const sceneBytes = decodeSceneBufferFromHtml(html);
    const offsets = findOpenCtmOffsets(sceneBytes);
    if (!offsets.length) throw new Error('В HTML найден DentalWebGL.m_Data, но внутри не найдены OpenCTM mesh-блоки.');

    const files = [];
    const meshes = [];
    const prefix = options.prefix || 'part';
    for (let i = 0; i < offsets.length; i++) {
      const mesh = decodeCtmMesh(sceneBytes, offsets[i]);
      const stl = writeBinaryStl(mesh.vertices, mesh.indices);
      const name = `${prefix}_${String(i + 1).padStart(3, '0')}.stl`;
      files.push({ name, data: stl });
      meshes.push({ name, offset: mesh.offset, vertexCount: mesh.vertexCount, triangleCount: mesh.triangleCount, stlBytes: stl.length });
    }
    return { zip: makeZip(files), sceneBytes: sceneBytes.length, meshCount: meshes.length, meshes };
  }

  async function convertHtmlFileToZip(file, options = {}) {
    const html = await readFileAsText(file);
    return convertHtmlTextToZip(html, options);
  }

  const api = { extractBase64SceneFromHtml, decodeSceneBufferFromHtml, findOpenCtmOffsets, decodeCtmMesh, writeBinaryStl, convertHtmlTextToZip, convertHtmlFileToZip };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ExocadConverter = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
