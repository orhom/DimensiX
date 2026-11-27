import { buildBLASFromTriangles, type BLAS, type TriangleRecord } from './BVHBuilder';

export interface WorkerBuildBlasRequest {
  type: 'buildBlas';
  requestId: number;
  geometryKey: string;
  positions: Float32Array;
  normals?: Float32Array;
  uvs?: Float32Array;
  indices?: Uint16Array | Uint32Array;
  submeshes: Array<{ startIndex: number; count: number; materialIndex: number }>;
}

export interface WorkerBuildBlasResponse {
  type: 'blasBuilt';
  requestId: number;
  geometryKey: string;
  blas: BLAS;
}

const AABB_PAD = 1e-4;

function extractTrianglesFromBuffers(req: WorkerBuildBlasRequest): TriangleRecord[] {
  const pos = req.positions;
  const norm = req.normals;
  const uv = req.uvs;
  const idx = req.indices;
  const totalIndices = idx ? idx.length : Math.floor(pos.length / 3);
  const groups =
    req.submeshes.length > 0
      ? req.submeshes
      : [{ startIndex: 0, count: totalIndices, materialIndex: 0 }];

  const triangles: TriangleRecord[] = [];

  for (const grp of groups) {
    const start = Math.max(0, grp.startIndex);
    const end = Math.min(totalIndices, grp.startIndex + grp.count);
    for (let i = start; i + 2 < end; i += 3) {
      const i0 = idx ? idx[i] : i;
      const i1 = idx ? idx[i + 1] : i + 1;
      const i2 = idx ? idx[i + 2] : i + 2;

      const p0: [number, number, number] = [pos[i0 * 3], pos[i0 * 3 + 1], pos[i0 * 3 + 2]];
      const p1: [number, number, number] = [pos[i1 * 3], pos[i1 * 3 + 1], pos[i1 * 3 + 2]];
      const p2: [number, number, number] = [pos[i2 * 3], pos[i2 * 3 + 1], pos[i2 * 3 + 2]];

      const e1x = p1[0] - p0[0];
      const e1y = p1[1] - p0[1];
      const e1z = p1[2] - p0[2];
      const e2x = p2[0] - p0[0];
      const e2y = p2[1] - p0[1];
      const e2z = p2[2] - p0[2];
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const areaSq = cx * cx + cy * cy + cz * cz;
      if (areaSq < 1e-14) continue;

      const areaLen = Math.sqrt(areaSq) || 1;
      const faceN: [number, number, number] = [cx / areaLen, cy / areaLen, cz / areaLen];

      const readNorm = (vIdx: number): [number, number, number] => {
        if (!norm) return faceN;
        const nx = norm[vIdx * 3];
        const ny = norm[vIdx * 3 + 1];
        const nz = norm[vIdx * 3 + 2];
        const l = Math.hypot(nx, ny, nz);
        return l > 1e-6 ? [nx / l, ny / l, nz / l] : faceN;
      };

      const readUv = (vIdx: number): [number, number] => {
        if (!uv) return [0, 0];
        return [uv[vIdx * 2], uv[vIdx * 2 + 1]];
      };

      triangles.push({
        p0,
        p1,
        p2,
        n0: readNorm(i0),
        n1: readNorm(i1),
        n2: readNorm(i2),
        uv0: readUv(i0),
        uv1: readUv(i1),
        uv2: readUv(i2),
        materialIndex: grp.materialIndex,
        centroid: [
          (p0[0] + p1[0] + p2[0]) / 3,
          (p0[1] + p1[1] + p2[1]) / 3,
          (p0[2] + p1[2] + p2[2]) / 3,
        ],
        min: [
          Math.min(p0[0], p1[0], p2[0]) - AABB_PAD,
          Math.min(p0[1], p1[1], p2[1]) - AABB_PAD,
          Math.min(p0[2], p1[2], p2[2]) - AABB_PAD,
        ],
        max: [
          Math.max(p0[0], p1[0], p2[0]) + AABB_PAD,
          Math.max(p0[1], p1[1], p2[1]) + AABB_PAD,
          Math.max(p0[2], p1[2], p2[2]) + AABB_PAD,
        ],
      });
    }
  }

  return triangles;
}

if (typeof self !== 'undefined' && typeof (self as unknown as { document?: unknown }).document === 'undefined') {
  self.onmessage = (event: MessageEvent<WorkerBuildBlasRequest>) => {
    const req = event.data;
    if (req.type !== 'buildBlas') return;
    const tris = extractTrianglesFromBuffers(req);
    const blas = buildBLASFromTriangles(req.geometryKey, tris);
    const res: WorkerBuildBlasResponse = {
      type: 'blasBuilt',
      requestId: req.requestId,
      geometryKey: req.geometryKey,
      blas,
    };
    (self as unknown as Worker).postMessage(res);
  };
}
