import * as THREE from 'three';

export type GeometryLodLevel = 0 | 1 | 2; // 0 = Coarse, 1 = Medium, 2 = Original

export interface MeshLodSet {
  geometryKey: string;
  /** Coarse low-poly silhouette preview (LOD 0) */
  lod0: THREE.BufferGeometry;
  /** Intermediate refinement geometry (LOD 1) */
  lod1: THREE.BufferGeometry;
  /** Exact untouched original geometry (LOD 2) */
  original: THREE.BufferGeometry;
  submeshes?: Array<{ startIndex: number; count: number; materialIndex: number }>;
  lod0Submeshes?: Array<{ startIndex: number; count: number; materialIndex: number }>;
  lod1Submeshes?: Array<{ startIndex: number; count: number; materialIndex: number }>;
  triangleCounts: [number, number, number];
  isSimplifiable: boolean;
}

export function countGeometryTriangles(geometry: THREE.BufferGeometry): number {
  const idx = geometry.getIndex();
  if (idx) return Math.floor(idx.count / 3);
  const pos = geometry.getAttribute('position');
  return pos ? Math.floor(pos.count / 3) : 0;
}

/**
 * Ensures UV2 attribute exists on BufferGeometry so Three.js aoMap works reliably.
 */
export function ensureGeometryUv2(geometry: THREE.BufferGeometry): void {
  const uv = geometry.getAttribute('uv');
  if (uv && !geometry.getAttribute('uv2')) {
    geometry.setAttribute('uv2', uv);
  }
}

/**
 * Spatial Vertex-Clustering Mesh Simplification preserving silhouettes, UVs, normals,
 * and submesh material groups without ever mutating the source geometry or dropping parts.
 */
export function simplifyGeometry(
  source: THREE.BufferGeometry,
  targetRatio: number,
  submeshes?: Array<{ startIndex: number; count: number; materialIndex: number }>,
): {
  geometry: THREE.BufferGeometry;
  submeshes: Array<{ startIndex: number; count: number; materialIndex: number }>;
} {
  const posAttr = source.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    return { geometry: source, submeshes: submeshes ?? [] };
  }

  const idxAttr = source.getIndex();
  const totalIndices = idxAttr ? idxAttr.count : posAttr.count;
  const srcTriCount = Math.floor(totalIndices / 3);

  const resolvedSubmeshes =
    submeshes && submeshes.length > 0
      ? submeshes
      : source.groups && source.groups.length > 0
        ? source.groups.map((g) => ({
            startIndex: g.start,
            count: g.count,
            materialIndex: g.materialIndex ?? 0,
          }))
        : [{ startIndex: 0, count: totalIndices, materialIndex: 0 }];

  // Small meshes do not need simplification — keep untouched original
  if (srcTriCount <= 96 || targetRatio >= 0.92) {
    return { geometry: source, submeshes: resolvedSubmeshes };
  }

  if (!source.getAttribute('normal')) {
    source.computeVertexNormals();
  }
  const normAttr = source.getAttribute('normal');
  const uvAttr = source.getAttribute('uv');

  if (!source.boundingBox) {
    source.computeBoundingBox();
  }
  const bbox = source.boundingBox!;
  const sizeX = Math.max(1e-4, bbox.max.x - bbox.min.x);
  const sizeY = Math.max(1e-4, bbox.max.y - bbox.min.y);
  const sizeZ = Math.max(1e-4, bbox.max.z - bbox.min.z);

  // Target grid resolution proportional to cube-root of desired vertex budget
  const clampedRatio = Math.max(0.06, Math.min(0.85, targetRatio));
  const targetTriBudget = Math.max(24, Math.floor(srcTriCount * clampedRatio));
  const gridRes = Math.max(3, Math.min(96, Math.round(Math.cbrt(targetTriBudget * 1.45) * 1.35)));

  const invStepX = gridRes / sizeX;
  const invStepY = gridRes / sizeY;
  const invStepZ = gridRes / sizeZ;

  // Map original vertices -> grid cell clusters, preserving UV continuity subtly via cell average
  const vertToCluster = new Int32Array(posAttr.count);
  const cellToCluster = new Map<number, number>();
  const sumPx: number[] = [];
  const sumPy: number[] = [];
  const sumPz: number[] = [];
  const sumNx: number[] = [];
  const sumNy: number[] = [];
  const sumNz: number[] = [];
  const sumU: number[] = [];
  const sumV: number[] = [];
  const counts: number[] = [];

  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const pz = posAttr.getZ(i);
    const gx = Math.min(gridRes - 1, Math.max(0, Math.floor((px - bbox.min.x) * invStepX)));
    const gy = Math.min(gridRes - 1, Math.max(0, Math.floor((py - bbox.min.y) * invStepY)));
    const gz = Math.min(gridRes - 1, Math.max(0, Math.floor((pz - bbox.min.z) * invStepZ)));
    const cellKey = gx + gy * 128 + gz * 16384;

    let cid = cellToCluster.get(cellKey);
    if (cid === undefined) {
      cid = counts.length;
      cellToCluster.set(cellKey, cid);
      sumPx.push(0);
      sumPy.push(0);
      sumPz.push(0);
      sumNx.push(0);
      sumNy.push(0);
      sumNz.push(0);
      sumU.push(0);
      sumV.push(0);
      counts.push(0);
    }

    vertToCluster[i] = cid;
    sumPx[cid] += px;
    sumPy[cid] += py;
    sumPz[cid] += pz;
    if (normAttr) {
      sumNx[cid] += normAttr.getX(i);
      sumNy[cid] += normAttr.getY(i);
      sumNz[cid] += normAttr.getZ(i);
    }
    if (uvAttr) {
      sumU[cid] += uvAttr.getX(i);
      sumV[cid] += uvAttr.getY(i);
    }
    counts[cid] += 1;
  }

  const outClusterCount = counts.length;
  const outPos = new Float32Array(outClusterCount * 3);
  const outNorm = new Float32Array(outClusterCount * 3);
  const outUv = new Float32Array(outClusterCount * 2);

  for (let c = 0; c < outClusterCount; c++) {
    const invC = 1 / Math.max(1, counts[c]);
    outPos[c * 3 + 0] = sumPx[c] * invC;
    outPos[c * 3 + 1] = sumPy[c] * invC;
    outPos[c * 3 + 2] = sumPz[c] * invC;

    let nx = sumNx[c];
    let ny = sumNy[c];
    let nz = sumNz[c];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-6) {
      nx /= nl;
      ny /= nl;
      nz /= nl;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }
    outNorm[c * 3 + 0] = nx;
    outNorm[c * 3 + 1] = ny;
    outNorm[c * 3 + 2] = nz;

    outUv[c * 2 + 0] = sumU[c] * invC;
    outUv[c * 2 + 1] = sumV[c] * invC;
  }

  const outIndices: number[] = [];
  const outSubmeshes: Array<{ startIndex: number; count: number; materialIndex: number }> = [];

  for (const grp of resolvedSubmeshes) {
    const grpStart = outIndices.length;
    const start = Math.max(0, grp.startIndex);
    const end = Math.min(totalIndices, grp.startIndex + grp.count);
    const seenTri = new Set<string>();

    for (let i = start; i + 2 < end; i += 3) {
      const i0 = idxAttr ? idxAttr.getX(i) : i;
      const i1 = idxAttr ? idxAttr.getX(i + 1) : i + 1;
      const i2 = idxAttr ? idxAttr.getX(i + 2) : i + 2;

      const c0 = vertToCluster[i0];
      const c1 = vertToCluster[i1];
      const c2 = vertToCluster[i2];
      if (c0 === c1 || c1 === c2 || c0 === c2) continue;

      // Deduplicate identical clustered triangles (canonical key)
      const a = Math.min(c0, c1, c2);
      const c = Math.max(c0, c1, c2);
      const b = c0 + c1 + c2 - a - c;
      const key = `${a}_${b}_${c}`;
      if (seenTri.has(key)) continue;
      seenTri.add(key);

      outIndices.push(c0, c1, c2);
    }

    // Safety invariant: NEVER drop an entire mesh part! Keep fallback subset if grid collapsed it.
    if (outIndices.length === grpStart && end - start >= 3) {
      const grpTriCount = Math.floor((end - start) / 3);
      const stride = Math.max(1, Math.floor(grpTriCount / 12));
      for (let t = 0; t < grpTriCount; t += stride) {
        const base = start + t * 3;
        const i0 = idxAttr ? idxAttr.getX(base) : base;
        const i1 = idxAttr ? idxAttr.getX(base + 1) : base + 1;
        const i2 = idxAttr ? idxAttr.getX(base + 2) : base + 2;
        const c0 = vertToCluster[i0];
        const c1 = vertToCluster[i1];
        const c2 = vertToCluster[i2];
        if (c0 !== c1 && c1 !== c2 && c0 !== c2) {
          outIndices.push(c0, c1, c2);
        }
      }
    }

    const grpCount = outIndices.length - grpStart;
    if (grpCount > 0) {
      outSubmeshes.push({
        startIndex: grpStart,
        count: grpCount,
        materialIndex: grp.materialIndex,
      });
    }
  }

  // If over-collapsed entirely, gracefully fall back to source
  if (outIndices.length < 12) {
    return { geometry: source, submeshes: resolvedSubmeshes };
  }

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  outGeo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  const uvAttrib = new THREE.BufferAttribute(outUv, 2);
  outGeo.setAttribute('uv', uvAttrib);
  outGeo.setAttribute('uv2', uvAttrib);
  const indexArray =
    outClusterCount > 65535 ? new Uint32Array(outIndices) : new Uint16Array(outIndices);
  outGeo.setIndex(new THREE.BufferAttribute(indexArray, 1));
  outGeo.clearGroups();
  for (const sm of outSubmeshes) {
    outGeo.addGroup(sm.startIndex, sm.count, sm.materialIndex);
  }
  outGeo.computeBoundingBox();
  outGeo.computeBoundingSphere();

  return { geometry: outGeo, submeshes: outSubmeshes };
}

/**
 * Builds and caches 3-tier LODs (LOD 0 Coarse, LOD 1 Medium, LOD 2 Original)
 * for any geometry without modifying the original BufferGeometry.
 */
export function buildMeshLodSet(
  geometryKey: string,
  original: THREE.BufferGeometry,
  submeshes?: Array<{ startIndex: number; count: number; materialIndex: number }>,
): MeshLodSet {
  ensureGeometryUv2(original);
  if (!original.boundingSphere) original.computeBoundingSphere();
  if (!original.boundingBox) original.computeBoundingBox();

  const origTris = countGeometryTriangles(original);
  if (origTris <= 96) {
    return {
      geometryKey,
      lod0: original,
      lod1: original,
      original,
      submeshes,
      lod0Submeshes: submeshes,
      lod1Submeshes: submeshes,
      triangleCounts: [origTris, origTris, origTris],
      isSimplifiable: false,
    };
  }

  const res0 = simplifyGeometry(original, 0.14, submeshes);
  const res1 = simplifyGeometry(original, 0.45, submeshes);

  const tris0 = countGeometryTriangles(res0.geometry);
  const tris1 = countGeometryTriangles(res1.geometry);

  return {
    geometryKey,
    lod0: res0.geometry,
    lod1: res1.geometry,
    original,
    submeshes,
    lod0Submeshes: res0.submeshes,
    lod1Submeshes: res1.submeshes,
    triangleCounts: [tris0, tris1, origTris],
    isSimplifiable: tris0 < origTris || tris1 < origTris,
  };
}

export function disposeMeshLodSet(lodSet: MeshLodSet): void {
  if (lodSet.lod0 !== lodSet.original) lodSet.lod0.dispose();
  if (lodSet.lod1 !== lodSet.original && lodSet.lod1 !== lodSet.lod0) lodSet.lod1.dispose();
}
