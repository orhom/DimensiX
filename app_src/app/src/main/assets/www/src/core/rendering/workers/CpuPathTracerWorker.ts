import {
  applyDistanceAndHeightFog,
  computeAtmosphereState,
  evaluateProceduralSkyColor,
  type ComputedAtmosphereState,
} from '../../world/WorldAtmosphereSystem';
import { DEFAULT_WORLD_SETTINGS, type WorldSettings } from '../../world/WorldSettings';
import {
  buildEquirectangularEnvCdf,
  type EnvCdfData,
} from '../../world/WorldEnvironmentLibrary';
import { computeMaterialF0Rgb, equirectUvFromDir, srgbToLinearChannel } from '../PbrColorMath';
import {
  computeUnifiedStudioFillBalance,
  EMISSIVE_TRI_TEXELS,
  resolveUnifiedBackgroundState,
} from '../UnifiedLightingSystem';

interface CpuWorldEnvPayload {
  width: number;
  height: number;
  rgbaFloat32: Float32Array;
  cdf?: EnvCdfData;
}

interface CpuScenePayload {
  bvhNodesData: Float32Array;
  triData: Float32Array;
  instanceData: Float32Array;
  materialsData: Float32Array;
  lightsData: Float32Array;
  emissiveTriData?: Float32Array;
  emissiveTriCount?: number;
  emissiveTotalPower?: number;
  texArrayData: Uint8Array;
  texLayerSize: number;
  texLayerCount: number;
  instanceCount: number;
  lightCount: number;
  worldEnv?: CpuWorldEnvPayload | null;
}

export interface CpuTraceTileRequest {
  type: 'initScene' | 'traceTile';
  jobId: string;
  scene?: CpuScenePayload;
  requestId?: number;
  tx?: number;
  tyTop?: number;
  tw?: number;
  th?: number;
  exportW?: number;
  exportH?: number;
  startSample?: number;
  batchSamples?: number;
  maxBounces?: number;
  camPos?: [number, number, number];
  camForward?: [number, number, number];
  camRight?: [number, number, number];
  camUp?: [number, number, number];
  tanHalfFov?: number;
  aspect?: number;
  dofEnabled?: boolean;
  dofFocus?: number;
  dofAperture?: number;
  envIntensity?: number;
  worldSettings?: WorldSettings;
}

export interface CpuTraceTileResponse {
  type: 'tracedTile';
  requestId: number;
  jobId: string;
  sumRgba: Float32Array;
}

const scenes = new Map<string, CpuScenePayload>();

const PI = Math.PI;
const INV_PI = 1 / Math.PI;
const EPS = 1e-4;
const INF_DIST = 1e20;

function pcgHash(stateArr: Uint32Array): number {
  const s = (Math.imul(stateArr[0], 747796405) + 2891336453) >>> 0;
  stateArr[0] = s;
  const shift = ((s >>> 28) + 4) >>> 0;
  const word = Math.imul((s >>> shift) ^ s, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

function rand01(rng: Uint32Array): number {
  return pcgHash(rng) / 4294967296;
}

function safeInv(v: number): number {
  return Math.abs(v) > 1e-8 ? 1 / v : v >= 0 ? 1e8 : -1e8;
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function sampleTexLayerCpu(
  sc: CpuScenePayload,
  slotVal: number,
  u: number,
  v: number,
): [number, number, number, number] {
  const layer = Math.round(slotVal);
  const S = sc.texLayerSize;
  if (layer < 0 || layer >= sc.texLayerCount || S <= 0) {
    return [1, 1, 1, 1];
  }
  const fx = fract(u) * S - 0.5;
  const fy = fract(v) * S - 0.5;
  const x0 = ((Math.floor(fx) % S) + S) % S;
  const y0 = ((Math.floor(fy) % S) + S) % S;
  const x1 = (x0 + 1) % S;
  const y1 = (y0 + 1) % S;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);

  const layerOffset = layer * S * S;
  const i00 = (layerOffset + y0 * S + x0) * 4;
  const i10 = (layerOffset + y0 * S + x1) * 4;
  const i01 = (layerOffset + y1 * S + x0) * 4;
  const i11 = (layerOffset + y1 * S + x1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const d = sc.texArrayData;
  return [
    (d[i00 + 0] * w00 + d[i10 + 0] * w10 + d[i01 + 0] * w01 + d[i11 + 0] * w11) / 255,
    (d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11) / 255,
    (d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11) / 255,
    (d[i00 + 3] * w00 + d[i10 + 3] * w10 + d[i01 + 3] * w01 + d[i11 + 3] * w11) / 255,
  ];
}

function intersectAABB(
  rox: number,
  roy: number,
  roz: number,
  idx: number,
  idy: number,
  idz: number,
  bMinX: number,
  bMinY: number,
  bMinZ: number,
  bMaxX: number,
  bMaxY: number,
  bMaxZ: number,
  tMax: number,
): number {
  const t0x = (bMinX - rox) * idx;
  const t1x = (bMaxX - rox) * idx;
  const t0y = (bMinY - roy) * idy;
  const t1y = (bMaxY - roy) * idy;
  const t0z = (bMinZ - roz) * idz;
  const t1z = (bMaxZ - roz) * idz;

  const tSmX = t0x < t1x ? t0x : t1x;
  const tBgX = t0x > t1x ? t0x : t1x;
  const tSmY = t0y < t1y ? t0y : t1y;
  const tBgY = t0y > t1y ? t0y : t1y;
  const tSmZ = t0z < t1z ? t0z : t1z;
  const tBgZ = t0z > t1z ? t0z : t1z;

  const tNear = Math.max(EPS, tSmX, tSmY, tSmZ);
  const tFar = Math.min(tMax, tBgX, tBgY, tBgZ);
  return tNear <= tFar ? tNear : INF_DIST;
}

interface CpuHit {
  t: number;
  px: number;
  py: number;
  pz: number;
  nx: number;
  ny: number;
  nz: number;
  gnx: number;
  gny: number;
  gnz: number;
  tx: number;
  ty: number;
  tz: number;
  bx: number;
  by: number;
  bz: number;
  u: number;
  v: number;
  matIdx: number;
  frontFace: boolean;
  isLight: boolean;
  lightR: number;
  lightG: number;
  lightB: number;
  lightArea: number;
}

function buildOnb(nx: number, ny: number, nz: number): [number, number, number, number, number, number] {
  const ux = Math.abs(nz) < 0.999 ? 0 : 1;
  const uy = 0;
  const uz = Math.abs(nz) < 0.999 ? 1 : 0;
  let tx = uy * nz - uz * ny;
  let ty = uz * nx - ux * nz;
  let tz = ux * ny - uy * nx;
  const tl = Math.hypot(tx, ty, tz) || 1;
  tx /= tl;
  ty /= tl;
  tz /= tl;
  const bx = ny * tz - nz * ty;
  const by = nz * tx - nx * tz;
  const bz = nx * ty - ny * tx;
  return [tx, ty, tz, bx, by, bz];
}

function intersectSceneCpu(
  sc: CpuScenePayload,
  rox: number,
  roy: number,
  roz: number,
  rdx: number,
  rdy: number,
  rdz: number,
  tMaxIn: number,
  includeLights: boolean,
  hit: CpuHit,
  includeGround = true,
): boolean {
  hit.t = tMaxIn;
  hit.matIdx = -1;
  hit.isLight = false;
  let found = false;

  // Ground disc y = -0.005 (hidden when sky visibility is OFF)
  if (includeGround && Math.abs(rdy) > 1e-5) {
    const tg = (-0.005 - roy) / rdy;
    if (tg > EPS && tg < hit.t) {
      const gx = rox + rdx * tg;
      const gz = roz + rdz * tg;
      if (gx * gx + gz * gz <= 42 * 42) {
        hit.t = tg;
        hit.px = gx;
        hit.py = -0.005;
        hit.pz = gz;
        hit.nx = 0;
        hit.ny = rdy < 0 ? 1 : -1;
        hit.nz = 0;
        hit.gnx = 0;
        hit.gny = hit.ny;
        hit.gnz = 0;
        hit.tx = 1;
        hit.ty = 0;
        hit.tz = 0;
        hit.bx = 0;
        hit.by = 0;
        hit.bz = 1;
        hit.u = gx * 0.25;
        hit.v = gz * 0.25;
        hit.matIdx = -2;
        hit.frontFace = rdy < 0;
        found = true;
      }
    }
  }

  // Area lights
  if (includeLights) {
    const ld = sc.lightsData;
    for (let li = 0; li < sc.lightCount; li++) {
      const lb = li * 24;
      if (Math.abs(ld[lb + 3] - 3) > 0.2) continue;
      const dx = ld[lb + 4];
      const dy = ld[lb + 5];
      const dz = ld[lb + 6];
      const dLen = Math.hypot(dx, dy, dz) || 1;
      const ldx = dx / dLen;
      const ldy = dy / dLen;
      const ldz = dz / dLen;
      const denom = rdx * ldx + rdy * ldy + rdz * ldz;
      if (Math.abs(denom) <= 1e-5) continue;
      const tl =
        ((ld[lb + 0] - rox) * ldx + (ld[lb + 1] - roy) * ldy + (ld[lb + 2] - roz) * ldz) / denom;
      if (tl > EPS && tl < hit.t) {
        const px = rox + rdx * tl;
        const py = roy + rdy * tl;
        const pz = roz + rdz * tl;
        const vx = px - ld[lb + 0];
        const vy = py - ld[lb + 1];
        const vz = pz - ld[lb + 2];
        const uProj = vx * ld[lb + 16] + vy * ld[lb + 17] + vz * ld[lb + 18];
        const vProj = vx * ld[lb + 20] + vy * ld[lb + 21] + vz * ld[lb + 22];
        const w = Math.max(ld[lb + 12], 0.1);
        const h = Math.max(ld[lb + 13], 0.1);
        if (Math.abs(uProj) <= w * 0.5 && Math.abs(vProj) <= h * 0.5) {
          hit.t = tl;
          hit.px = px;
          hit.py = py;
          hit.pz = pz;
          hit.nx = denom < 0 ? -ldx : ldx;
          hit.ny = denom < 0 ? -ldy : ldy;
          hit.nz = denom < 0 ? -ldz : ldz;
          hit.gnx = hit.nx;
          hit.gny = hit.ny;
          hit.gnz = hit.nz;
          hit.tx = ld[lb + 16];
          hit.ty = ld[lb + 17];
          hit.tz = ld[lb + 18];
          hit.bx = ld[lb + 20];
          hit.by = ld[lb + 21];
          hit.bz = ld[lb + 22];
          hit.matIdx = -3;
          hit.frontFace = denom < 0;
          hit.isLight = true;
          const mult = Math.max(ld[lb + 7], 0.1);
          hit.lightR = ld[lb + 8] * mult;
          hit.lightG = ld[lb + 9] * mult;
          hit.lightB = ld[lb + 10] * mult;
          hit.lightArea = w * h;
          found = true;
        }
      }
    }
  }

  if (sc.instanceCount <= 0) return found;

  const bvh = sc.bvhNodesData;
  const tris = sc.triData;
  const inst = sc.instanceData;

  const irdx = safeInv(rdx);
  const irdy = safeInv(rdy);
  const irdz = safeInv(rdz);

  const tlasStack = new Int32Array(32);
  let tlasSp = 0;
  tlasStack[tlasSp++] = 0;

  const blasStack = new Int32Array(48);

  let hitTriIdx = -1;
  let hitU = 0;
  let hitV = 0;
  let hitInstBase = 0;

  while (tlasSp > 0) {
    const nIdx = tlasStack[--tlasSp];
    const nb = nIdx * 8;
    if (
      intersectAABB(
        rox,
        roy,
        roz,
        irdx,
        irdy,
        irdz,
        bvh[nb + 0],
        bvh[nb + 1],
        bvh[nb + 2],
        bvh[nb + 4],
        bvh[nb + 5],
        bvh[nb + 6],
        hit.t,
      ) >= hit.t
    ) {
      continue;
    }

    const primCount = bvh[nb + 7];
    if (primCount > 0) {
      const firstInst = Math.round(bvh[nb + 3]);
      const instCount = Math.round(primCount);
      for (let ii = 0; ii < instCount; ii++) {
        const iBase = (firstInst + ii) * 48;
        const lRox =
          inst[iBase + 0] * rox + inst[iBase + 4] * roy + inst[iBase + 8] * roz + inst[iBase + 12];
        const lRoy =
          inst[iBase + 1] * rox + inst[iBase + 5] * roy + inst[iBase + 9] * roz + inst[iBase + 13];
        const lRoz =
          inst[iBase + 2] * rox + inst[iBase + 6] * roy + inst[iBase + 10] * roz + inst[iBase + 14];
        const lRdx = inst[iBase + 0] * rdx + inst[iBase + 4] * rdy + inst[iBase + 8] * rdz;
        const lRdy = inst[iBase + 1] * rdx + inst[iBase + 5] * rdy + inst[iBase + 9] * rdz;
        const lRdz = inst[iBase + 2] * rdx + inst[iBase + 6] * rdy + inst[iBase + 10] * rdz;
        const lIrdx = safeInv(lRdx);
        const lIrdy = safeInv(lRdy);
        const lIrdz = safeInv(lRdz);

        let blasSp = 0;
        blasStack[blasSp++] = Math.round(inst[iBase + 44]);

        while (blasSp > 0) {
          const bIdx = blasStack[--blasSp];
          const bb = bIdx * 8;
          if (
            intersectAABB(
              lRox,
              lRoy,
              lRoz,
              lIrdx,
              lIrdy,
              lIrdz,
              bvh[bb + 0],
              bvh[bb + 1],
              bvh[bb + 2],
              bvh[bb + 4],
              bvh[bb + 5],
              bvh[bb + 6],
              hit.t,
            ) >= hit.t
          ) {
            continue;
          }

          const bCount = bvh[bb + 7];
          if (bCount > 0) {
            const firstTri = Math.round(bvh[bb + 3]);
            const tCount = Math.round(bCount);
            for (let ti = 0; ti < tCount; ti++) {
              const tIdx = firstTri + ti;
              const tb = tIdx * 28;
              const p0x = tris[tb + 0];
              const p0y = tris[tb + 1];
              const p0z = tris[tb + 2];
              const e1x = tris[tb + 4] - p0x;
              const e1y = tris[tb + 5] - p0y;
              const e1z = tris[tb + 6] - p0z;
              const e2x = tris[tb + 8] - p0x;
              const e2y = tris[tb + 9] - p0y;
              const e2z = tris[tb + 10] - p0z;

              const px = lRdy * e2z - lRdz * e2y;
              const py = lRdz * e2x - lRdx * e2z;
              const pz = lRdx * e2y - lRdy * e2x;
              const det = e1x * px + e1y * py + e1z * pz;
              if (Math.abs(det) < 1e-7) continue;
              const invDet = 1 / det;

              const tx = lRox - p0x;
              const ty = lRoy - p0y;
              const tz = lRoz - p0z;
              const u = (tx * px + ty * py + tz * pz) * invDet;
              if (u < 0 || u > 1) continue;

              const qx = ty * e1z - tz * e1y;
              const qy = tz * e1x - tx * e1z;
              const qz = tx * e1y - ty * e1x;
              const v = (lRdx * qx + lRdy * qy + lRdz * qz) * invDet;
              if (v < 0 || u + v > 1) continue;

              const tt = (e2x * qx + e2y * qy + e2z * qz) * invDet;
              if (tt >= EPS && tt < hit.t) {
                hit.t = tt;
                hitTriIdx = tIdx;
                hitU = u;
                hitV = v;
                hitInstBase = iBase;
                found = true;
              }
            }
          } else if (blasSp < 46) {
            blasStack[blasSp++] = Math.round(-bvh[bb + 7] - 1);
            blasStack[blasSp++] = Math.round(bvh[bb + 3]);
          }
        }
      }
    } else if (tlasSp < 30) {
      tlasStack[tlasSp++] = Math.round(-bvh[nb + 7] - 1);
      tlasStack[tlasSp++] = Math.round(bvh[nb + 3]);
    }
  }

  if (hitTriIdx >= 0) {
    const tb = hitTriIdx * 28;
    const w = 1 - hitU - hitV;
    const lnx = tris[tb + 12] * w + tris[tb + 16] * hitU + tris[tb + 20] * hitV;
    const lny = tris[tb + 13] * w + tris[tb + 17] * hitU + tris[tb + 21] * hitV;
    const lnz = tris[tb + 14] * w + tris[tb + 18] * hitU + tris[tb + 22] * hitV;

    const e1x = tris[tb + 4] - tris[tb + 0];
    const e1y = tris[tb + 5] - tris[tb + 1];
    const e1z = tris[tb + 6] - tris[tb + 2];
    const e2x = tris[tb + 8] - tris[tb + 0];
    const e2y = tris[tb + 9] - tris[tb + 1];
    const e2z = tris[tb + 10] - tris[tb + 2];
    const flx = e1y * e2z - e1z * e2y;
    const fly = e1z * e2x - e1x * e2z;
    const flz = e1x * e2y - e1y * e2x;

    const ib = hitInstBase;
    let wnx = inst[ib + 32] * lnx + inst[ib + 36] * lny + inst[ib + 40] * lnz;
    let wny = inst[ib + 33] * lnx + inst[ib + 37] * lny + inst[ib + 41] * lnz;
    let wnz = inst[ib + 34] * lnx + inst[ib + 38] * lny + inst[ib + 42] * lnz;
    const wnLen = Math.hypot(wnx, wny, wnz) || 1;
    wnx /= wnLen;
    wny /= wnLen;
    wnz /= wnLen;

    let gnx = inst[ib + 32] * flx + inst[ib + 36] * fly + inst[ib + 40] * flz;
    let gny = inst[ib + 33] * flx + inst[ib + 37] * fly + inst[ib + 41] * flz;
    let gnz = inst[ib + 34] * flx + inst[ib + 38] * fly + inst[ib + 42] * flz;
    const gnLen = Math.hypot(gnx, gny, gnz) || 1;
    gnx /= gnLen;
    gny /= gnLen;
    gnz /= gnLen;

    hit.px = rox + rdx * hit.t;
    hit.py = roy + rdy * hit.t;
    hit.pz = roz + rdz * hit.t;
    const uv0x = tris[tb + 3];
    const uv0y = tris[tb + 7];
    const uv1x = tris[tb + 11];
    const uv1y = tris[tb + 15];
    const uv2x = tris[tb + 19];
    const uv2y = tris[tb + 23];
    hit.u = uv0x * w + uv1x * hitU + uv2x * hitV;
    hit.v = uv0y * w + uv1y * hitU + uv2y * hitV;
    hit.matIdx = Math.round(inst[ib + 45]) + Math.round(tris[tb + 24]);
    hit.frontFace = rdx * gnx + rdy * gny + rdz * gnz < 0;
    if (!hit.frontFace) {
      gnx = -gnx;
      gny = -gny;
      gnz = -gnz;
    }
    if (wnx * gnx + wny * gny + wnz * gnz < 0) {
      wnx = -wnx;
      wny = -wny;
      wnz = -wnz;
    }
    hit.gnx = gnx;
    hit.gny = gny;
    hit.gnz = gnz;
    hit.nx = wnx;
    hit.ny = wny;
    hit.nz = wnz;

    const dU1 = uv1x - uv0x;
    const dV1 = uv1y - uv0y;
    const dU2 = uv2x - uv0x;
    const dV2 = uv2y - uv0y;
    const detUv = dU1 * dV2 - dU2 * dV1;
    if (Math.abs(detUv) > 1e-6) {
      const invUv = 1 / detUv;
      const ltx = (e1x * dV2 - e2x * dV1) * invUv;
      const lty = (e1y * dV2 - e2y * dV1) * invUv;
      const ltz = (e1z * dV2 - e2z * dV1) * invUv;
      const lbx = (e2x * dU1 - e1x * dU2) * invUv;
      const lby = (e2y * dU1 - e1y * dU2) * invUv;
      const lbz = (e2z * dU1 - e1z * dU2) * invUv;
      let wtx = inst[ib + 16] * ltx + inst[ib + 20] * lty + inst[ib + 24] * ltz;
      let wty = inst[ib + 17] * ltx + inst[ib + 21] * lty + inst[ib + 25] * ltz;
      let wtz = inst[ib + 18] * ltx + inst[ib + 22] * lty + inst[ib + 26] * ltz;
      let wbx = inst[ib + 16] * lbx + inst[ib + 20] * lby + inst[ib + 24] * lbz;
      let wby = inst[ib + 17] * lbx + inst[ib + 21] * lby + inst[ib + 25] * lbz;
      let wbz = inst[ib + 18] * lbx + inst[ib + 22] * lby + inst[ib + 26] * lbz;
      const dotTN = wtx * wnx + wty * wny + wtz * wnz;
      wtx -= wnx * dotTN;
      wty -= wny * dotTN;
      wtz -= wnz * dotTN;
      const tl = Math.hypot(wtx, wty, wtz);
      if (tl > 1e-5) {
        hit.tx = wtx / tl;
        hit.ty = wty / tl;
        hit.tz = wtz / tl;
        const dotBN = wbx * wnx + wby * wny + wbz * wnz;
        const dotBT = wbx * hit.tx + wby * hit.ty + wbz * hit.tz;
        wbx -= wnx * dotBN + hit.tx * dotBT;
        wby -= wny * dotBN + hit.ty * dotBT;
        wbz -= wnz * dotBN + hit.tz * dotBT;
        const bl = Math.hypot(wbx, wby, wbz);
        if (bl > 1e-5) {
          hit.bx = wbx / bl;
          hit.by = wby / bl;
          hit.bz = wbz / bl;
        } else {
          const sign = detUv < 0 ? -1 : 1;
          hit.bx = (wny * hit.tz - wnz * hit.ty) * sign;
          hit.by = (wnz * hit.tx - wnx * hit.tz) * sign;
          hit.bz = (wnx * hit.ty - wny * hit.tx) * sign;
        }
      } else {
        const onb = buildOnb(wnx, wny, wnz);
        hit.tx = onb[0];
        hit.ty = onb[1];
        hit.tz = onb[2];
        hit.bx = onb[3];
        hit.by = onb[4];
        hit.bz = onb[5];
      }
    } else {
      const onb = buildOnb(wnx, wny, wnz);
      hit.tx = onb[0];
      hit.ty = onb[1];
      hit.tz = onb[2];
      hit.bx = onb[3];
      hit.by = onb[4];
      hit.bz = onb[5];
    }
  }

  return found;
}

function sampleEquirectEnvCpu(
  env: CpuWorldEnvPayload,
  rdx: number,
  rdy: number,
  rdz: number,
  rotRad: number,
  envMult: number,
): [number, number, number] {
  const [u, v] = equirectUvFromDir(rdx, rdy, rdz, rotRad);
  const fx = u * (env.width - 1);
  const fy = v * (env.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = (x0 + 1) % env.width;
  const y1 = Math.min(env.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const i00 = (y0 * env.width + x0) * 4;
  const i10 = (y0 * env.width + x1) * 4;
  const i01 = (y1 * env.width + x0) * 4;
  const i11 = (y1 * env.width + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  const d = env.rgbaFloat32;
  return [
    (d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11) * envMult,
    (d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11) * envMult,
    (d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11) * envMult,
  ];
}

function ensureCpuEnvCdf(env: CpuWorldEnvPayload): EnvCdfData {
  if (!env.cdf) {
    env.cdf = buildEquirectangularEnvCdf(env.rgbaFloat32, env.width, env.height, 128, 64);
  }
  return env.cdf;
}

function evalEnvPdfCpu(
  env: CpuWorldEnvPayload,
  rdx: number,
  rdy: number,
  rdz: number,
  rotRad: number,
): number {
  const cdf = ensureCpuEnvCdf(env);
  const [u, vRaw] = equirectUvFromDir(rdx, rdy, rdz, rotRad);
  const v = Math.max(0.0005, Math.min(0.9995, vRaw));
  const x = Math.max(0, Math.min(cdf.width - 1, Math.floor(u * cdf.width)));
  const y = Math.max(0, Math.min(cdf.height - 1, Math.floor(v * cdf.height)));
  return Math.max(1e-6, cdf.rgbaFloat32[(y * cdf.width + x) * 4 + 1]);
}

function ggxDistributionCpu(nDotH: number, alpha: number): number {
  const a2 = alpha * alpha;
  const d = nDotH * nDotH * (a2 - 1) + 1;
  return a2 / Math.max(PI * d * d, 1e-6);
}

function smithG1Cpu(nDotX: number, k: number): number {
  return nDotX / Math.max(nDotX * (1 - k) + k, 1e-6);
}

function evalPbrBsdfCpu(
  nx: number,
  ny: number,
  nz: number,
  vx: number,
  vy: number,
  vz: number,
  lx: number,
  ly: number,
  lz: number,
  albR: number,
  albG: number,
  albB: number,
  rough: number,
  metal: number,
  trans: number,
  ior: number,
  specInt: number,
  specR: number,
  specG: number,
  specB: number,
): [number, number, number, number] {
  const nDotL = Math.max(0, nx * lx + ny * ly + nz * lz);
  const nDotV = Math.max(0, nx * vx + ny * vy + nz * vz);
  if (nDotL <= 0 || nDotV <= 0) return [0, 0, 0, 0];

  const rClamped = Math.max(0.025, rough);
  let hx = vx + lx;
  let hy = vy + ly;
  let hz = vz + lz;
  const hl = Math.hypot(hx, hy, hz) || 1;
  hx /= hl;
  hy /= hl;
  hz /= hl;

  const nDotH = Math.max(0, nx * hx + ny * hy + nz * hz);
  const vDotH = Math.max(0, vx * hx + vy * hy + vz * hz);

  const [f0R, f0G, f0B] = computeMaterialF0Rgb(
    [albR, albG, albB],
    metal,
    ior,
    specInt,
    [specR, specG, specB],
  );
  const fresPow = Math.pow(Math.max(0, Math.min(1, 1 - vDotH)), 5);
  const fR = f0R + (1 - f0R) * fresPow;
  const fG = f0G + (1 - f0G) * fresPow;
  const fB = f0B + (1 - f0B) * fresPow;

  const alpha = rClamped * rClamped;
  const D = ggxDistributionCpu(nDotH, alpha);
  const r1 = rClamped + 1;
  const k = (r1 * r1) / 8;
  const G = smithG1Cpu(nDotV, k) * smithG1Cpu(nDotL, k);
  const denom = Math.max(4 * nDotV * nDotL, 1e-5);
  const specScale = (D * G) / denom;
  const diffMult = (1 - metal) * (1 - trans) * INV_PI;

  const specProb = Math.min(
    0.95,
    Math.max(0.1, 0.25 + (metal + (1 - rClamped) * 0.4 + specInt * 0.12) * 0.65),
  );
  const diffPdf = nDotL * INV_PI;
  const specPdf = (D * nDotH) / Math.max(4 * vDotH, 1e-5);
  const outPdf = diffPdf + (specPdf - diffPdf) * specProb;

  return [
    (1 - fR) * diffMult * albR + fR * specScale,
    (1 - fG) * diffMult * albG + fG * specScale,
    (1 - fB) * diffMult * albB + fB * specScale,
    outPdf,
  ];
}

function evalEnvironmentCpu(
  sc: CpuScenePayload,
  rdx: number,
  rdy: number,
  rdz: number,
  atmo: ComputedAtmosphereState,
  world: WorldSettings,
  envTexScale: number,
  includeSunDisc: boolean,
): [number, number, number] {
  if (sc.worldEnv && world.environmentMode === 'hdri') {
    const rotRad = (world.hdriRotation * PI) / 180;
    return sampleEquirectEnvCpu(
      sc.worldEnv,
      rdx,
      rdy,
      rdz,
      rotRad,
      world.environmentIntensity * envTexScale,
    );
  }
  const rgb = evaluateProceduralSkyColor(rdx, rdy, rdz, atmo, world, includeSunDisc);
  return [rgb[0] * envTexScale, rgb[1] * envTexScale, rgb[2] * envTexScale];
}

function traceTileBatchCpu(sc: CpuScenePayload, req: CpuTraceTileRequest): Float32Array {
  const tx = req.tx ?? 0;
  const tyTop = req.tyTop ?? 0;
  const tw = req.tw ?? 64;
  const th = req.th ?? 64;
  const exportW = req.exportW ?? tw;
  const exportH = req.exportH ?? th;
  const startSample = req.startSample ?? 0;
  const batchSamples = req.batchSamples ?? 1;
  const maxBounces = req.maxBounces ?? 4;
  const camPos = req.camPos ?? [0, 2, 5];
  const camFwd = req.camForward ?? [0, 0, -1];
  const camRight = req.camRight ?? [1, 0, 0];
  const camUp = req.camUp ?? [0, 1, 0];
  const tanHalfFov = req.tanHalfFov ?? 0.46;
  const aspect = req.aspect ?? exportW / exportH;
  const envIntensity = req.envIntensity ?? 1.0;
  const world = req.worldSettings ?? DEFAULT_WORLD_SETTINGS;
  const atmo = computeAtmosphereState(world, 0);
  const envTexScale = envIntensity / Math.max(world.environmentIntensity || 1, 1e-4);

  const out = new Float32Array(tw * th * 4);
  const rng = new Uint32Array(1);
  const hit: CpuHit = {
    t: 0,
    px: 0,
    py: 0,
    pz: 0,
    nx: 0,
    ny: 0,
    nz: 0,
    gnx: 0,
    gny: 0,
    gnz: 0,
    tx: 1,
    ty: 0,
    tz: 0,
    bx: 0,
    by: 0,
    bz: 1,
    u: 0,
    v: 0,
    matIdx: -1,
    frontFace: true,
    isLight: false,
    lightR: 0,
    lightG: 0,
    lightB: 0,
    lightArea: 1,
  };
  const shadowHit: CpuHit = { ...hit };

  for (let localY = 0; localY < th; localY++) {
    const glPy = exportH - 1 - (tyTop + localY) + 0.5;
    for (let localX = 0; localX < tw; localX++) {
      const glPx = tx + localX + 0.5;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let s = 0; s < batchSamples; s++) {
        const sampleIdx = startSample + s;
        rng[0] =
          (Math.imul(Math.floor(glPx), 1973) +
            Math.imul(Math.floor(glPy), 9277) +
            Math.imul(sampleIdx + 1, 26699)) >>>
          0;
        pcgHash(rng);

        const jx = rand01(rng) - 0.5;
        const jy = rand01(rng) - 0.5;
        const ndcX = ((glPx + jx) / exportW) * 2 - 1;
        const ndcY = ((glPy + jy) / exportH) * 2 - 1;

        let rox = camPos[0];
        let roy = camPos[1];
        let roz = camPos[2];
        let rdx = camFwd[0] + camRight[0] * (ndcX * aspect * tanHalfFov) + camUp[0] * (ndcY * tanHalfFov);
        let rdy = camFwd[1] + camRight[1] * (ndcX * aspect * tanHalfFov) + camUp[1] * (ndcY * tanHalfFov);
        let rdz = camFwd[2] + camRight[2] * (ndcX * aspect * tanHalfFov) + camUp[2] * (ndcY * tanHalfFov);
        const rdLen = Math.hypot(rdx, rdy, rdz) || 1;
        rdx /= rdLen;
        rdy /= rdLen;
        rdz /= rdLen;

        const primaryRoy = roy;
        const primaryRdy = rdy;
        let primaryHitDist = -1;

        let thrR = 1;
        let thrG = 1;
        let thrB = 1;
        let radR = 0;
        let radG = 0;
        let radB = 0;
        let prevSpecular = true;
        let prevBsdfPdf = 1;
        const hasHdriCdf = Boolean(sc.worldEnv && world.environmentMode === 'hdri');
        const bgState = resolveUnifiedBackgroundState(world);
        const skyVisible = bgState.showProceduralSky;
        const envLightingOn = bgState.envLightingEnabled;
        const bgLinear = bgState.effectiveLinearRgb;
        const fillBalance = computeUnifiedStudioFillBalance(
          sc.lightCount > 0,
          envLightingOn,
          hasHdriCdf,
        );
        let prevSnx = 0;
        let prevSny = 1;
        let prevSnz = 0;

        for (let bounce = 0; bounce < maxBounces + 2; bounce++) {
          if (bounce >= maxBounces) break;
          if (!intersectSceneCpu(sc, rox, roy, roz, rdx, rdy, rdz, INF_DIST, true, hit, skyVisible)) {
            if (bounce === 0 && !skyVisible) {
              radR += thrR * bgLinear[0];
              radG += thrG * bgLinear[1];
              radB += thrB * bgLinear[2];
              break;
            }
            if (bounce > 0 && !envLightingOn) {
              break;
            }
            let [skyR, skyG, skyB] = evalEnvironmentCpu(
              sc,
              rdx,
              rdy,
              rdz,
              atmo,
              world,
              envTexScale,
              bounce === 0 || prevSpecular,
            );
            if (bounce === 0 && atmo.fogEnabled && atmo.fogDensity > 0.0001) {
              const horizonBand = Math.exp(-Math.abs(rdy) * (5 + 9 * atmo.heightFog));
              const fogMix = Math.min(0.92, Math.max(0, horizonBand * (0.35 + atmo.fogDensity * 18)));
              skyR = skyR + (atmo.fogColor[0] - skyR) * fogMix;
              skyG = skyG + (atmo.fogColor[1] - skyG) * fogMix;
              skyB = skyB + (atmo.fogColor[2] - skyB) * fogMix;
            }
            let envMisW = 1;
            if (bounce > 0 && !prevSpecular) {
              if (hasHdriCdf && sc.worldEnv) {
                const envPdf = evalEnvPdfCpu(
                  sc.worldEnv,
                  rdx,
                  rdy,
                  rdz,
                  (world.hdriRotation * PI) / 180,
                );
                envMisW =
                  (prevBsdfPdf * prevBsdfPdf) /
                  Math.max(prevBsdfPdf * prevBsdfPdf + envPdf * envPdf, 1e-6);
              } else {
                const skyPdf = Math.max(0, prevSnx * rdx + prevSny * rdy + prevSnz * rdz) * INV_PI;
                envMisW =
                  (prevBsdfPdf * prevBsdfPdf) /
                  Math.max(prevBsdfPdf * prevBsdfPdf + skyPdf * skyPdf, 1e-6);
              }
            }
            radR += thrR * skyR * envMisW;
            radG += thrG * skyG * envMisW;
            radB += thrB * skyB * envMisW;
            break;
          }
          if (bounce === 0 && primaryHitDist < 0) {
            primaryHitDist = hit.t;
          }

          if (hit.isLight) {
            radR += thrR * hit.lightR;
            radG += thrG * hit.lightG;
            radB += thrB * hit.lightB;
            break;
          }

          let albR = 0.7;
          let albG = 0.7;
          let albB = 0.7;
          let rough = 0.45;
          let metal = 0.1;
          let trans = 0;
          let ior = 1.5;
          let opacity = 1;
          let emR = 0;
          let emG = 0;
          let emB = 0;
          let ao = 1;
          let specR = 1;
          let specG = 1;
          let specB = 1;
          let specInt = 0.5;
          let snx = hit.nx;
          let sny = hit.ny;
          let snz = hit.nz;

          if (hit.matIdx === -2) {
            albR = 0.00518;
            albG = 0.00699;
            albB = 0.01599;
            rough = 0.92;
            metal = 0.05;
          } else if (hit.matIdx >= 0) {
            const mb = hit.matIdx * 32;
            albR = sc.materialsData[mb + 0];
            albG = sc.materialsData[mb + 1];
            albB = sc.materialsData[mb + 2];
            rough = Math.max(0.0, Math.min(1, sc.materialsData[mb + 3]));
            metal = Math.max(0, Math.min(1, sc.materialsData[mb + 4]));
            trans = Math.max(0, Math.min(1, sc.materialsData[mb + 5]));
            ior = Math.max(1, Math.min(2.5, sc.materialsData[mb + 6]));
            opacity = Math.max(0, Math.min(1, sc.materialsData[mb + 7]));
            emR = sc.materialsData[mb + 8];
            emG = sc.materialsData[mb + 9];
            emB = sc.materialsData[mb + 10];

            const sBase = sc.materialsData[mb + 12];
            const sNorm = sc.materialsData[mb + 13];
            const sRough = sc.materialsData[mb + 14];
            const sMetal = sc.materialsData[mb + 15];
            const sAo = sc.materialsData[mb + 16];
            const sHeight = sc.materialsData[mb + 17];
            const sOpacity = sc.materialsData[mb + 18];
            const sEmissive = sc.materialsData[mb + 19];
            const sSpec = sc.materialsData[mb + 20];

            const normStr = sc.materialsData[mb + 21];
            const aoInt = sc.materialsData[mb + 22];
            const heightScale = sc.materialsData[mb + 23];

            specR = sc.materialsData[mb + 24];
            specG = sc.materialsData[mb + 25];
            specB = sc.materialsData[mb + 26];
            specInt = sc.materialsData[mb + 27];

            const tiledU = hit.u * sc.materialsData[mb + 28] + sc.materialsData[mb + 30];
            const tiledV = hit.v * sc.materialsData[mb + 29] + sc.materialsData[mb + 31];

            if (sBase >= -0.25) {
              const bc = sampleTexLayerCpu(sc, sBase, tiledU, tiledV);
              albR *= srgbToLinearChannel(bc[0]);
              albG *= srgbToLinearChannel(bc[1]);
              albB *= srgbToLinearChannel(bc[2]);
              if (bc[3] < 0.995 && sOpacity < -0.25) opacity *= bc[3];
            }

            if (sNorm >= -0.25 && normStr > 0.001) {
              const nm = sampleTexLayerCpu(sc, sNorm, tiledU, tiledV);
              const ntx = (nm[0] * 2 - 1) * normStr;
              const nty = (nm[1] * 2 - 1) * normStr;
              const ntz = Math.max(0.05, nm[2] * 2 - 1);
              const pxn = hit.tx * ntx + hit.bx * nty + snx * ntz;
              const pyn = hit.ty * ntx + hit.by * nty + sny * ntz;
              const pzn = hit.tz * ntx + hit.bz * nty + snz * ntz;
              const pl = Math.hypot(pxn, pyn, pzn) || 1;
              snx = pxn / pl;
              sny = pyn / pl;
              snz = pzn / pl;
            }

            if (sHeight >= -0.25 && heightScale > 0.0005) {
              const step = 1 / Math.max(sc.texLayerSize, 64);
              const h0 = sampleTexLayerCpu(sc, sHeight, tiledU, tiledV)[0];
              const hu = sampleTexLayerCpu(sc, sHeight, tiledU + step, tiledV)[0];
              const hv = sampleTexLayerCpu(sc, sHeight, tiledU, tiledV + step)[0];
              const gain = heightScale * 20;
              const pxn = snx - (hit.tx * (hu - h0) + hit.bx * (hv - h0)) * gain;
              const pyn = sny - (hit.ty * (hu - h0) + hit.by * (hv - h0)) * gain;
              const pzn = snz - (hit.tz * (hu - h0) + hit.bz * (hv - h0)) * gain;
              const pl = Math.hypot(pxn, pyn, pzn) || 1;
              snx = pxn / pl;
              sny = pyn / pl;
              snz = pzn / pl;
            }

            if (sRough >= -0.25) {
              rough = Math.max(0.0, Math.min(1, rough * sampleTexLayerCpu(sc, sRough, tiledU, tiledV)[1]));
            }
            if (sMetal >= -0.25) {
              metal = Math.max(0, Math.min(1, metal * sampleTexLayerCpu(sc, sMetal, tiledU, tiledV)[2]));
            }
            if (sAo >= -0.25) {
              const aov = sampleTexLayerCpu(sc, sAo, tiledU, tiledV)[0];
              ao = Math.max(0, Math.min(1, 1 + (aov - 1) * aoInt));
            }
            if (sOpacity >= -0.25) {
              const opSample = sampleTexLayerCpu(sc, sOpacity, tiledU, tiledV);
              const opVal = opSample[3] < 0.99 ? opSample[3] : opSample[0];
              opacity = Math.max(0, Math.min(1, opacity * opVal));
            }
            if (sEmissive >= -0.25) {
              const em = sampleTexLayerCpu(sc, sEmissive, tiledU, tiledV);
              emR *= srgbToLinearChannel(em[0]);
              emG *= srgbToLinearChannel(em[1]);
              emB *= srgbToLinearChannel(em[2]);
            }
            if (sSpec >= -0.25) {
              const sp = sampleTexLayerCpu(sc, sSpec, tiledU, tiledV);
              specR *= srgbToLinearChannel(sp[0]);
              specG *= srgbToLinearChannel(sp[1]);
              specB *= srgbToLinearChannel(sp[2]);
              specInt *= sp[3] < 0.99 ? sp[3] : (sp[0] + sp[1] + sp[2]) / 3;
            }
          }
          const evalRough = Math.max(0.025, rough);

          if (opacity < 0.995 && rand01(rng) > opacity) {
            rox = hit.px + rdx * EPS * 3;
            roy = hit.py + rdy * EPS * 3;
            roz = hit.pz + rdz * EPS * 3;
            continue;
          }

          radR += thrR * emR;
          radG += thrG * emG;
          radB += thrB * emB;

          prevSnx = snx;
          prevSny = sny;
          prevSnz = snz;
          const vx = -rdx;
          const vy = -rdy;
          const vz = -rdz;

          if (trans > 0.05 && rand01(rng) < trans) {
            const eta = hit.frontFace ? 1 / ior : ior;
            const nDotI = rdx * snx + rdy * sny + rdz * snz;
            const k = 1 - eta * eta * (1 - nDotI * nDotI);
            const cosI = Math.min(1, Math.max(0, Math.abs(nDotI)));
            const r0 = Math.pow((1 - ior) / (1 + ior), 2);
            const fresnel = r0 + (1 - r0) * Math.pow(1 - cosI, 5);
            if (k < 0 || rand01(rng) < fresnel) {
              rdx = rdx - 2 * nDotI * snx;
              rdy = rdy - 2 * nDotI * sny;
              rdz = rdz - 2 * nDotI * snz;
              rox = hit.px + hit.gnx * EPS * 2;
              roy = hit.py + hit.gny * EPS * 2;
              roz = hit.pz + hit.gnz * EPS * 2;
            } else {
              const sqK = Math.sqrt(k);
              rdx = eta * rdx - (eta * nDotI + sqK) * snx;
              rdy = eta * rdy - (eta * nDotI + sqK) * sny;
              rdz = eta * rdz - (eta * nDotI + sqK) * snz;
              rox = hit.px - hit.gnx * EPS * 2.5;
              roy = hit.py - hit.gny * EPS * 2.5;
              roz = hit.pz - hit.gnz * EPS * 2.5;
              thrR *= 0.55 + 0.45 * Math.max(albR, 0.15);
              thrG *= 0.55 + 0.45 * Math.max(albG, 0.15);
              thrB *= 0.55 + 0.45 * Math.max(albB, 0.15);
            }
            const l = Math.hypot(rdx, rdy, rdz) || 1;
            rdx /= l;
            rdy /= l;
            rdz /= l;
            continue;
          }

          if (sc.lightCount > 0) {
            const li = Math.min(sc.lightCount - 1, Math.floor(rand01(rng) * sc.lightCount));
            const lb = li * 24;
            const lType = sc.lightsData[lb + 3];
            const ox = hit.px + hit.gnx * EPS * 2;
            const oy = hit.py + hit.gny * EPS * 2;
            const oz = hit.pz + hit.gnz * EPS * 2;
            let lx = 0;
            let ly = 1;
            let lz = 0;
            let dist = 100;
            let lr = 0;
            let lg = 0;
            let lbC = 0;
            let lPdf = 1 / sc.lightCount;
            let validL = true;

            if (lType < 0.5) {
              const toX = sc.lightsData[lb + 0] - ox;
              const toY = sc.lightsData[lb + 1] - oy;
              const toZ = sc.lightsData[lb + 2] - oz;
              dist = Math.hypot(toX, toY, toZ);
              const lRange = Math.max(sc.lightsData[lb + 11], 0);
              if (lRange > 0 && dist > lRange) validL = false;
              lx = toX / (dist || 1);
              ly = toY / (dist || 1);
              lz = toZ / (dist || 1);
              let att = 1 / Math.max(dist * dist, 0.01);
              if (lRange > 0) {
                const ratio = dist / lRange;
                const rf = Math.max(0, Math.min(1, 1 - ratio * ratio * ratio * ratio));
                att *= rf * rf;
              }
              const e = sc.lightsData[lb + 7] * att;
              lr = sc.lightsData[lb + 8] * e;
              lg = sc.lightsData[lb + 9] * e;
              lbC = sc.lightsData[lb + 10] * e;
            } else if (lType < 1.5) {
              const sLen =
                Math.hypot(sc.lightsData[lb + 4], sc.lightsData[lb + 5], sc.lightsData[lb + 6]) || 1;
              lx = -sc.lightsData[lb + 4] / sLen;
              ly = -sc.lightsData[lb + 5] / sLen;
              lz = -sc.lightsData[lb + 6] / sLen;
              dist = 150;
              const e = sc.lightsData[lb + 7];
              lr = sc.lightsData[lb + 8] * e;
              lg = sc.lightsData[lb + 9] * e;
              lbC = sc.lightsData[lb + 10] * e;
            } else if (lType < 2.5) {
              const toX = sc.lightsData[lb + 0] - ox;
              const toY = sc.lightsData[lb + 1] - oy;
              const toZ = sc.lightsData[lb + 2] - oz;
              dist = Math.hypot(toX, toY, toZ);
              const lRange = Math.max(sc.lightsData[lb + 11], 0);
              if (lRange > 0 && dist > lRange) validL = false;
              lx = toX / (dist || 1);
              ly = toY / (dist || 1);
              lz = toZ / (dist || 1);
              const cosAngle = -(
                lx * sc.lightsData[lb + 4] +
                ly * sc.lightsData[lb + 5] +
                lz * sc.lightsData[lb + 6]
              );
              const cosOuter = sc.lightsData[lb + 12];
              const outerAngle = Math.acos(Math.max(-1, Math.min(1, cosOuter)));
              const penumbra = Math.max(0, Math.min(1, sc.lightsData[lb + 13]));
              const cosInner = Math.cos(outerAngle * (1 - penumbra));
              const denomSpot = Math.max(cosInner - cosOuter, 1e-4);
              const tSpot = Math.max(0, Math.min(1, (cosAngle - cosOuter) / denomSpot));
              const spotFactor = tSpot * tSpot * (3 - 2 * tSpot);
              if (spotFactor <= 0.001) validL = false;
              let att = 1 / Math.max(dist * dist, 0.01);
              if (lRange > 0) {
                const ratio = dist / lRange;
                const rf = Math.max(0, Math.min(1, 1 - ratio * ratio * ratio * ratio));
                att *= rf * rf;
              }
              const e = sc.lightsData[lb + 7] * att * spotFactor;
              lr = sc.lightsData[lb + 8] * e;
              lg = sc.lightsData[lb + 9] * e;
              lbC = sc.lightsData[lb + 10] * e;
            } else {
              const aw = Math.max(sc.lightsData[lb + 12], 0.1);
              const ah = Math.max(sc.lightsData[lb + 13], 0.1);
              const u = rand01(rng) - 0.5;
              const v = rand01(rng) - 0.5;
              const sx = sc.lightsData[lb + 0] + sc.lightsData[lb + 16] * (u * aw) + sc.lightsData[lb + 20] * (v * ah);
              const sy = sc.lightsData[lb + 1] + sc.lightsData[lb + 17] * (u * aw) + sc.lightsData[lb + 21] * (v * ah);
              const sz = sc.lightsData[lb + 2] + sc.lightsData[lb + 18] * (u * aw) + sc.lightsData[lb + 22] * (v * ah);
              const toX = sx - ox;
              const toY = sy - oy;
              const toZ = sz - oz;
              dist = Math.hypot(toX, toY, toZ);
              lx = toX / (dist || 1);
              ly = toY / (dist || 1);
              lz = toZ / (dist || 1);
              const cosL = Math.abs(
                -(lx * sc.lightsData[lb + 4] + ly * sc.lightsData[lb + 5] + lz * sc.lightsData[lb + 6]),
              );
              if (cosL <= 1e-4) validL = false;
              lPdf *= (dist * dist) / Math.max(aw * ah * cosL, 1e-5);
              const e = sc.lightsData[lb + 7];
              lr = sc.lightsData[lb + 8] * e;
              lg = sc.lightsData[lb + 9] * e;
              lbC = sc.lightsData[lb + 10] * e;
            }

            const nDotL = Math.max(0, snx * lx + sny * ly + snz * lz);
            if (validL && nDotL > 0) {
              const occluded =
                sc.lightsData[lb + 15] > 0.5 &&
                intersectSceneCpu(sc, ox, oy, oz, lx, ly, lz, dist - EPS * 2, false, shadowHit, skyVisible);
              if (!occluded) {
                const fDiffuse = (1 - metal) * (1 - trans) * INV_PI;
                const scale = (nDotL / Math.max(lPdf, 1e-5)) * fDiffuse;
                radR += thrR * albR * lr * scale;
                radG += thrG * albG * lg * scale;
                radB += thrB * albB * lbC * scale;
              }
            }
          }

          // Emissive Mesh Triangle NEE + Power Heuristic MIS
          if (sc.emissiveTriData && (sc.emissiveTriCount ?? 0) > 0 && (sc.emissiveTotalPower ?? 0) > 1e-6) {
            const eCount = sc.emissiveTriCount!;
            const eTotal = sc.emissiveTotalPower!;
            const xi = rand01(rng);
            let lo = 0;
            let hi = eCount - 1;
            while (lo < hi) {
              const mid = (lo + hi) >> 1;
              if (sc.emissiveTriData[(mid * EMISSIVE_TRI_TEXELS + 1) * 4 + 3] < xi) {
                lo = mid + 1;
              } else {
                hi = mid;
              }
            }
            const eb = lo * EMISSIVE_TRI_TEXELS * 4;
            const p0x = sc.emissiveTriData[eb + 0];
            const p0y = sc.emissiveTriData[eb + 1];
            const p0z = sc.emissiveTriData[eb + 2];
            const triArea = Math.max(sc.emissiveTriData[eb + 3], 1e-6);
            const p1x = sc.emissiveTriData[eb + 4];
            const p1y = sc.emissiveTriData[eb + 5];
            const p1z = sc.emissiveTriData[eb + 6];
            const p2x = sc.emissiveTriData[eb + 8];
            const p2y = sc.emissiveTriData[eb + 9];
            const p2z = sc.emissiveTriData[eb + 10];
            const eMatIdx = Math.round(sc.emissiveTriData[eb + 11]);
            const triPower = Math.max(sc.emissiveTriData[eb + 18], 1e-6);
            const isDouble = sc.emissiveTriData[eb + 19] > 0.5;

            const u1 = rand01(rng);
            const u2 = rand01(rng);
            const sq1 = Math.sqrt(u1);
            const b0 = 1 - sq1;
            const b1 = sq1 * (1 - u2);
            const b2 = sq1 * u2;

            const ox = hit.px + hit.gnx * EPS * 2;
            const oy = hit.py + hit.gny * EPS * 2;
            const oz = hit.pz + hit.gnz * EPS * 2;
            const toX = p0x * b0 + p1x * b1 + p2x * b2 - ox;
            const toY = p0y * b0 + p1y * b1 + p2y * b2 - oy;
            const toZ = p0z * b0 + p1z * b1 + p2z * b2 - oz;
            const dist = Math.hypot(toX, toY, toZ);
            if (dist > EPS * 5) {
              const lx = toX / dist;
              const ly = toY / dist;
              const lz = toZ / dist;
              const nDotL = Math.max(0, snx * lx + sny * ly + snz * lz);
              const e1x = p1x - p0x;
              const e1y = p1y - p0y;
              const e1z = p1z - p0z;
              const e2x = p2x - p0x;
              const e2y = p2y - p0y;
              const e2z = p2z - p0z;
              const tnx = e1y * e2z - e1z * e2y;
              const tny = e1z * e2x - e1x * e2z;
              const tnz = e1x * e2y - e1y * e2x;
              const tLen = Math.hypot(tnx, tny, tnz);
              if (nDotL > 0 && tLen > 1e-7) {
                const cosRaw = -(lx * (tnx / tLen) + ly * (tny / tLen) + lz * (tnz / tLen));
                const cosL = isDouble ? Math.abs(cosRaw) : Math.max(0, cosRaw);
                if (cosL > 1e-4 && !intersectSceneCpu(sc, ox, oy, oz, lx, ly, lz, dist - EPS * 4, false, shadowHit, skyVisible)) {
                  const emb = eMatIdx * 32;
                  let eeR = sc.materialsData[emb + 8];
                  let eeG = sc.materialsData[emb + 9];
                  let eeB = sc.materialsData[emb + 10];
                  const esEm = sc.materialsData[emb + 19];
                  if (esEm >= -0.25) {
                    const u0 = sc.emissiveTriData[eb + 12];
                    const v0 = sc.emissiveTriData[eb + 13];
                    const u1t = sc.emissiveTriData[eb + 14];
                    const v1t = sc.emissiveTriData[eb + 15];
                    const u2t = sc.emissiveTriData[eb + 16];
                    const v2t = sc.emissiveTriData[eb + 17];
                    const tu = (u0 * b0 + u1t * b1 + u2t * b2) * sc.materialsData[emb + 28] + sc.materialsData[emb + 30];
                    const tv = (v0 * b0 + v1t * b1 + v2t * b2) * sc.materialsData[emb + 29] + sc.materialsData[emb + 31];
                    const emS = sampleTexLayerCpu(sc, esEm, tu, tv);
                    eeR *= srgbToLinearChannel(emS[0]);
                    eeG *= srgbToLinearChannel(emS[1]);
                    eeB *= srgbToLinearChannel(emS[2]);
                  }
                  const lPdf = (triPower / eTotal) * ((dist * dist) / Math.max(triArea * cosL, 1e-5));
                  const [fR, fG, fB, bsdfPdf] = evalPbrBsdfCpu(
                    snx, sny, snz, vx, vy, vz, lx, ly, lz,
                    albR, albG, albB, evalRough, metal, trans, ior, specInt, specR, specG, specB,
                  );
                  if (bsdfPdf > 1e-6) {
                    const misW = (lPdf * lPdf) / Math.max(lPdf * lPdf + bsdfPdf * bsdfPdf, 1e-6);
                    const scW = (nDotL * misW) / Math.max(lPdf, 1e-5);
                    radR += thrR * Math.min(48, fR * eeR * scW);
                    radG += thrG * Math.min(48, fG * eeG * scW);
                    radB += thrB * Math.min(48, fB * eeB * scW);
                  }
                }
              }
            }
          }

          // HDRI 2D CDF Importance Sampling + MIS or procedural sky NEE
          if (envLightingOn && hasHdriCdf && sc.worldEnv) {
            const cdf = ensureCpuEnvCdf(sc.worldEnv);
            const cdfD = cdf.rgbaFloat32;
            const xi1 = rand01(rng);
            const xi2 = rand01(rng);
            let rLo = 0;
            let rHi = cdf.height - 1;
            const margOffset = cdf.height * cdf.width;
            while (rLo < rHi) {
              const mid = (rLo + rHi) >> 1;
              if (cdfD[(margOffset + mid) * 4] < xi1) rLo = mid + 1;
              else rHi = mid;
            }
            const rowY = rLo;
            const prevMarg = rowY > 0 ? cdfD[(margOffset + rowY - 1) * 4] : 0;
            const curMarg = cdfD[(margOffset + rowY) * 4];
            const fracY = Math.max(0, Math.min(1, (xi1 - prevMarg) / Math.max(curMarg - prevMarg, 1e-6)));
            const vSample = Math.max(0.0005, Math.min(0.9995, (rowY + fracY) / cdf.height));

            let cLo = 0;
            let cHi = cdf.width - 1;
            const rowOffset = rowY * cdf.width;
            while (cLo < cHi) {
              const mid = (cLo + cHi) >> 1;
              if (cdfD[(rowOffset + mid) * 4] < xi2) cLo = mid + 1;
              else cHi = mid;
            }
            const colX = cLo;
            const prevCond = colX > 0 ? cdfD[(rowOffset + colX - 1) * 4] : 0;
            const curCond = cdfD[(rowOffset + colX) * 4];
            const fracX = Math.max(0, Math.min(1, (xi2 - prevCond) / Math.max(curCond - prevCond, 1e-6)));
            const uSample = (colX + fracX) / cdf.width;

            const theta = (1 - vSample) * PI;
            const sinT = Math.max(1e-4, Math.sin(theta));
            const phi = (uSample - 0.5) * 2 * PI;
            const rDirX = sinT * Math.cos(phi);
            const rDirY = Math.cos(theta);
            const rDirZ = sinT * Math.sin(phi);
            const rotRad = (world.hdriRotation * PI) / 180;
            const cRot = Math.cos(rotRad);
            const sRot = Math.sin(rotRad);
            const lhx = rDirX * cRot + rDirZ * sRot;
            const lhy = rDirY;
            const lhz = -rDirX * sRot + rDirZ * cRot;

            const hNdotL = Math.max(0, snx * lhx + sny * lhy + snz * lhz);
            if (hNdotL > 0) {
              const ox = hit.px + hit.gnx * EPS * 2;
              const oy = hit.py + hit.gny * EPS * 2;
              const oz = hit.pz + hit.gnz * EPS * 2;
              if (!intersectSceneCpu(sc, ox, oy, oz, lhx, lhy, lhz, 180, false, shadowHit, skyVisible)) {
                const envPdf = Math.max(1e-6, cdfD[(rowOffset + colX) * 4 + 1]);
                const [er, eg, eb] = sampleEquirectEnvCpu(
                  sc.worldEnv,
                  lhx,
                  lhy,
                  lhz,
                  rotRad,
                  world.environmentIntensity * envTexScale,
                );
                const [fR, fG, fB, bsdfPdf] = evalPbrBsdfCpu(
                  snx,
                  sny,
                  snz,
                  vx,
                  vy,
                  vz,
                  lhx,
                  lhy,
                  lhz,
                  albR,
                  albG,
                  albB,
                  evalRough,
                  metal,
                  trans,
                  ior,
                  specInt,
                  specR,
                  specG,
                  specB,
                );
                if (bsdfPdf > 1e-6) {
                  const misW = (envPdf * envPdf) / Math.max(envPdf * envPdf + bsdfPdf * bsdfPdf, 1e-6);
                  const wScale = (hNdotL * misW * ao) / envPdf;
                  radR += thrR * Math.min(32, fR * er * wScale);
                  radG += thrG * Math.min(32, fG * eg * wScale);
                  radB += thrB * Math.min(32, fB * eb * wScale);
                }
              }
            }
          } else if (envLightingOn) {
            // Sky dome cosine NEE
            const [stx, sty, stz, sbx, sby, sbz] = buildOnb(snx, sny, snz);
            const su1 = rand01(rng);
            const su2 = rand01(rng);
            const sphi = 2 * PI * su1;
            const scos = Math.sqrt(Math.max(0, 1 - su2));
            const ssin = Math.sqrt(Math.max(0, su2));
            const dlx = stx * (Math.cos(sphi) * ssin) + sbx * (Math.sin(sphi) * ssin) + snx * scos;
            const dly = sty * (Math.cos(sphi) * ssin) + sby * (Math.sin(sphi) * ssin) + sny * scos;
            const dlz = stz * (Math.cos(sphi) * ssin) + sbz * (Math.sin(sphi) * ssin) + snz * scos;
            const dlPdf = scos * INV_PI;
            if (scos > 0 && dlPdf > 1e-5) {
              const ox = hit.px + hit.gnx * EPS * 2;
              const oy = hit.py + hit.gny * EPS * 2;
              const oz = hit.pz + hit.gnz * EPS * 2;
              if (!intersectSceneCpu(sc, ox, oy, oz, dlx, dly, dlz, 180, false, shadowHit, skyVisible)) {
                const [sr, sg, sb] = evalEnvironmentCpu(sc, dlx, dly, dlz, atmo, world, envTexScale, false);
                const [fR, fG, fB, bsdfPdf] = evalPbrBsdfCpu(
                  snx, sny, snz, vx, vy, vz, dlx, dly, dlz,
                  albR, albG, albB, evalRough, metal, trans, ior, specInt, specR, specG, specB,
                );
                if (bsdfPdf > 1e-6) {
                  const skyMis = (dlPdf * dlPdf) / Math.max(dlPdf * dlPdf + bsdfPdf * bsdfPdf, 1e-6);
                  const kW = (scos * skyMis * ao) / dlPdf;
                  radR += thrR * Math.min(16, fR * sr * kW);
                  radG += thrG * Math.min(16, fG * sg * kW);
                  radB += thrB * Math.min(16, fB * sb * kW);
                }
              }
            }

            if (atmo.sunIntensity > 0.01 || atmo.moonIntensity > 0.01) {
              const useSun = atmo.sunIntensity >= atmo.moonIntensity;
              const domDir = useSun ? atmo.sunDirection : atmo.moonDirection;
              const domCol = useSun ? atmo.sunColor : atmo.moonColor;
              const domInt = (useSun ? atmo.sunIntensity : atmo.moonIntensity) * fillBalance.sunDirectScale;
              if (domDir[1] > -0.02 && domInt > 0.005) {
                const [stx2, sty2, stz2, sbx2, sby2, sbz2] = buildOnb(domDir[0], domDir[1], domDir[2]);
                const sRad = 0.025 * Math.sqrt(rand01(rng));
                const sAng = 2 * PI * rand01(rng);
                let slx = domDir[0] + stx2 * (sRad * Math.cos(sAng)) + sbx2 * (sRad * Math.sin(sAng));
                let sly = domDir[1] + sty2 * (sRad * Math.cos(sAng)) + sby2 * (sRad * Math.sin(sAng));
                let slz = domDir[2] + stz2 * (sRad * Math.cos(sAng)) + sbz2 * (sRad * Math.sin(sAng));
                const slLen = Math.hypot(slx, sly, slz) || 1;
                slx /= slLen;
                sly /= slLen;
                slz /= slLen;
                const sNdotL = Math.max(0, snx * slx + sny * sly + snz * slz);
                if (sNdotL > 0) {
                  const ox = hit.px + hit.gnx * EPS * 2;
                  const oy = hit.py + hit.gny * EPS * 2;
                  const oz = hit.pz + hit.gnz * EPS * 2;
                  if (!intersectSceneCpu(sc, ox, oy, oz, slx, sly, slz, 180, false, shadowHit, skyVisible)) {
                    const fDiff = (1 - metal) * (1 - trans) * INV_PI;
                    radR += thrR * albR * fDiff * domCol[0] * domInt * sNdotL;
                    radG += thrG * albG * fDiff * domCol[1] * domInt * sNdotL;
                    radB += thrB * albB * fDiff * domCol[2] * domInt * sNdotL;
                  }
                }
              }
            }
          }

          const specProb = Math.min(
            0.95,
            Math.max(0.1, 0.25 + (metal + (1 - evalRough) * 0.4 + specInt * 0.12) * 0.65),
          );
          const [f0R, f0G, f0B] = computeMaterialF0Rgb(
            [albR, albG, albB],
            metal,
            ior,
            specInt,
            [specR, specG, specB],
          );
          if (rand01(rng) < specProb) {
            const rx = -vx - 2 * (-vx * snx - vy * sny - vz * snz) * snx;
            const ry = -vy - 2 * (-vx * snx - vy * sny - vz * snz) * sny;
            const rz = -vz - 2 * (-vx * snx - vy * sny - vz * snz) * snz;
            const [txv, tyv, tzv, bxv, byv, bzv] = buildOnb(rx, ry, rz);
            const a = rand01(rng) * 2 * PI;
            const spread = evalRough * evalRough * 0.45 * Math.sqrt(rand01(rng));
            rdx = rx + txv * Math.cos(a) * spread + bxv * Math.sin(a) * spread;
            rdy = ry + tyv * Math.cos(a) * spread + byv * Math.sin(a) * spread;
            rdz = rz + tzv * Math.cos(a) * spread + bzv * Math.sin(a) * spread;
            const rl = Math.hypot(rdx, rdy, rdz) || 1;
            rdx /= rl;
            rdy /= rl;
            rdz /= rl;
            if (rdx * snx + rdy * sny + rdz * snz <= 0) break;
            const nDotOut = Math.max(0, Math.min(1, snx * rdx + sny * rdy + snz * rdz));
            const fresFactor = Math.pow(1 - nDotOut, 5);
            const fR = f0R + (1 - f0R) * fresFactor;
            const fG = f0G + (1 - f0G) * fresFactor;
            const fB = f0B + (1 - f0B) * fresFactor;
            thrR *= (fR * ao) / specProb;
            thrG *= (fG * ao) / specProb;
            thrB *= (fB * ao) / specProb;
            prevSpecular = !hasHdriCdf && evalRough < 0.08;
            const [, , , mixPdf] = evalPbrBsdfCpu(
              snx,
              sny,
              snz,
              vx,
              vy,
              vz,
              rdx,
              rdy,
              rdz,
              albR,
              albG,
              albB,
              evalRough,
              metal,
              trans,
              ior,
              specInt,
              specR,
              specG,
              specB,
            );
            prevBsdfPdf = mixPdf;
          } else {
            const nDotV = Math.max(0, Math.min(1, snx * vx + sny * vy + snz * vz));
            const fDiffTerm = Math.pow(1 - nDotV, 5);
            const fresVR = f0R + (1 - f0R) * fDiffTerm;
            const fresVG = f0G + (1 - f0G) * fDiffTerm;
            const fresVB = f0B + (1 - f0B) * fDiffTerm;
            const [txv, tyv, tzv, bxv, byv, bzv] = buildOnb(snx, sny, snz);
            const u1 = rand01(rng);
            const u2 = rand01(rng);
            const phi = 2 * PI * u1;
            const cosT = Math.sqrt(1 - u2);
            const sinT = Math.sqrt(u2);
            rdx = txv * Math.cos(phi) * sinT + bxv * Math.sin(phi) * sinT + snx * cosT;
            rdy = tyv * Math.cos(phi) * sinT + byv * Math.sin(phi) * sinT + sny * cosT;
            rdz = tzv * Math.cos(phi) * sinT + bzv * Math.sin(phi) * sinT + snz * cosT;
            const rl = Math.hypot(rdx, rdy, rdz) || 1;
            rdx /= rl;
            rdy /= rl;
            rdz /= rl;
            const invDiff = ((1 - metal) * (1 - trans) * ao) / Math.max(1 - specProb, 1e-5);
            thrR *= albR * (1 - fresVR) * invDiff;
            thrG *= albG * (1 - fresVG) * invDiff;
            thrB *= albB * (1 - fresVB) * invDiff;
            prevSpecular = false;
            const [, , , mixPdf] = evalPbrBsdfCpu(
              snx,
              sny,
              snz,
              vx,
              vy,
              vz,
              rdx,
              rdy,
              rdz,
              albR,
              albG,
              albB,
              evalRough,
              metal,
              trans,
              ior,
              specInt,
              specR,
              specG,
              specB,
            );
            prevBsdfPdf = mixPdf;
          }

          rox = hit.px + hit.gnx * EPS * 2;
          roy = hit.py + hit.gny * EPS * 2;
          roz = hit.pz + hit.gnz * EPS * 2;
        }

        if (primaryHitDist > 0 && atmo.fogEnabled && atmo.fogDensity > 0.0001) {
          const fogged = applyDistanceAndHeightFog(
            [radR, radG, radB],
            primaryHitDist,
            primaryRoy,
            primaryRdy,
            atmo,
          );
          radR = fogged[0];
          radG = fogged[1];
          radB = fogged[2];
        }

        sumR += Math.min(64, Math.max(0, radR));
        sumG += Math.min(64, Math.max(0, radG));
        sumB += Math.min(64, Math.max(0, radB));
      }

      const oIdx = (localY * tw + localX) * 4;
      out[oIdx] = sumR;
      out[oIdx + 1] = sumG;
      out[oIdx + 2] = sumB;
      out[oIdx + 3] = 1;
    }
  }

  return out;
}

self.onmessage = (event: MessageEvent<CpuTraceTileRequest>) => {
  const msg = event.data;
  if (msg.type === 'initScene' && msg.scene) {
    scenes.set(msg.jobId, msg.scene);
    return;
  }
  if (msg.type === 'traceTile' && msg.requestId !== undefined) {
    const sc = scenes.get(msg.jobId);
    if (!sc) return;
    const sumRgba = traceTileBatchCpu(sc, msg);
    const res: CpuTraceTileResponse = {
      type: 'tracedTile',
      requestId: msg.requestId,
      jobId: msg.jobId,
      sumRgba,
    };
    (self as unknown as Worker).postMessage(res, [sumRgba.buffer]);
  }
};
