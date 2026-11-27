export const FULLSCREEN_VERTEX_SHADER = `
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const PATH_TRACER_FRAGMENT_SHADER = `
precision highp float;
precision highp sampler2D;
precision highp sampler2DArray;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uPrevAccumTex;
uniform sampler2D uBvhNodesTex;
uniform sampler2D uTriTex;
uniform sampler2D uInstanceTex;
uniform sampler2D uMaterialTex;
uniform sampler2D uLightTex;
uniform sampler2D uEmissiveTriTex;
uniform sampler2DArray uTexArray;
uniform int uTexLayerSize;
uniform int uTexLayerCount;
uniform int uDebugMode;

uniform int uBvhNodesWidth;
uniform int uTriWidth;
uniform int uInstanceWidth;
uniform int uMaterialWidth;
uniform int uEmissiveTriWidth;
uniform int uInstanceCount;
uniform int uLightCount;
uniform int uEmissiveTriCount;
uniform float uEmissiveTotalPower;
uniform float uSunDirectScale;

uniform vec2 uResolution;
uniform vec2 uTileOrigin;
uniform int uSampleIndex;
uniform int uAccumReset;
uniform int uOutputSumMode;
uniform int uMaxBounces;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uDofEnabled;
uniform float uDofFocus;
uniform float uDofAperture;
uniform float uEnvIntensity;

// Synchronized World / Atmosphere / HDRI / Clouds / Fog uniforms
uniform sampler2D uWorldEnvTex;
uniform sampler2D uWorldEnvCdfTex;
uniform int uWorldEnvCdfValid;
uniform vec2 uWorldEnvCdfSize;
uniform int uWorldEnvMode; // 0 = procedural sky, 1 = equirectangular HDRI
uniform float uWorldEnvRotation;
uniform float uSkyVisible;
uniform float uEnvLightingEnabled;
uniform vec3 uBackgroundColor;
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uNadirColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform float uSunElevation;
uniform vec3 uMoonDir;
uniform vec3 uMoonColor;
uniform float uMoonIntensity;
uniform float uStarVisibility;
uniform float uStarDensity;
uniform float uDayFactor;
uniform float uTwilightFactor;
uniform float uCloudsEnabled;
uniform float uCloudDensity;
uniform float uCloudCoverage;
uniform float uCloudAltitude;
uniform float uCloudOffset;
uniform vec3 uCloudTint;
uniform float uCloudAtten;
uniform float uFogEnabled;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uHeightFog;

const float PI = 3.14159265359;
const float INV_PI = 0.31830988618;
const float INF_DIST = 1e20;
const float EPS = 1e-4;

// --- PCG Hash RNG ---
uint pcgHash(inout uint state) {
  state = state * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float rand01(inout uint state) {
  return float(pcgHash(state)) / 4294967296.0;
}

vec2 rand2(inout uint state) {
  return vec2(rand01(state), rand01(state));
}

// --- Texel Fetch Helpers ---
vec4 fetch1D(sampler2D tex, int texelIdx, int texWidth) {
  int y = texelIdx / texWidth;
  int x = texelIdx - y * texWidth;
  return texelFetch(tex, ivec2(x, y), 0);
}

mat4 fetchMat4(int baseTexel) {
  vec4 c0 = fetch1D(uInstanceTex, baseTexel + 0, uInstanceWidth);
  vec4 c1 = fetch1D(uInstanceTex, baseTexel + 1, uInstanceWidth);
  vec4 c2 = fetch1D(uInstanceTex, baseTexel + 2, uInstanceWidth);
  vec4 c3 = fetch1D(uInstanceTex, baseTexel + 3, uInstanceWidth);
  return mat4(c0, c1, c2, c3);
}

mat4 fetchWorldMat4(int baseTexel) {
  vec4 c0 = fetch1D(uInstanceTex, baseTexel + 4, uInstanceWidth);
  vec4 c1 = fetch1D(uInstanceTex, baseTexel + 5, uInstanceWidth);
  vec4 c2 = fetch1D(uInstanceTex, baseTexel + 6, uInstanceWidth);
  vec4 c3 = fetch1D(uInstanceTex, baseTexel + 7, uInstanceWidth);
  return mat4(c0, c1, c2, c3);
}

mat3 fetchNormalMat3(int baseTexel) {
  vec3 c0 = fetch1D(uInstanceTex, baseTexel + 8, uInstanceWidth).xyz;
  vec3 c1 = fetch1D(uInstanceTex, baseTexel + 9, uInstanceWidth).xyz;
  vec3 c2 = fetch1D(uInstanceTex, baseTexel + 10, uInstanceWidth).xyz;
  return mat3(c0, c1, c2);
}

void buildONB(vec3 n, out vec3 t, out vec3 b) {
  vec3 up = abs(n.z) < 0.999 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  t = normalize(cross(up, n));
  b = cross(n, t);
}

vec3 sRGBTransferEOTF(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  return mix(x / 12.92, pow((x + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), x));
}

vec4 sampleTexLayerLod(float slotVal, vec2 uv, float lod) {
  float maxLayer = max(0.0, float(uTexLayerCount - 1));
  float layer = clamp(floor(slotVal + 0.5), 0.0, maxLayer);
  return textureLod(uTexArray, vec3(uv, layer), lod);
}

struct HitRecord {
  float t;
  vec3 pos;
  vec3 normal;
  vec3 geomNormal;
  vec3 tangent;
  vec3 bitangent;
  vec2 uv;
  float uvWorldScale;
  float triArea;
  int materialIdx;
  bool frontFace;
  bool isEmissiveLight;
  vec3 lightEmission;
  float lightArea;
};

struct Material {
  vec3 albedo;
  float roughness;
  float metalness;
  float transmission;
  float ior;
  float opacity;
  vec3 emissive;
  float ao;
  float heightSample;
  vec3 specularColor;
  float specularIntensity;
  bool doubleSided;
};

Material loadMaterialAndPerturbNormal(
  int idx,
  vec2 rawUv,
  float uvWorldScale,
  float rayDist,
  float ndotV,
  int bounce,
  vec3 T,
  vec3 B,
  vec3 N,
  out vec3 perturbedN
) {
  int base = idx * 8;
  vec4 m0 = fetch1D(uMaterialTex, base + 0, uMaterialWidth);
  vec4 m1 = fetch1D(uMaterialTex, base + 1, uMaterialWidth);
  vec4 m2 = fetch1D(uMaterialTex, base + 2, uMaterialWidth);
  vec4 m3 = fetch1D(uMaterialTex, base + 3, uMaterialWidth);
  vec4 m4 = fetch1D(uMaterialTex, base + 4, uMaterialWidth);
  vec4 m5 = fetch1D(uMaterialTex, base + 5, uMaterialWidth);
  vec4 m6 = fetch1D(uMaterialTex, base + 6, uMaterialWidth);
  vec4 m7 = fetch1D(uMaterialTex, base + 7, uMaterialWidth);

  vec2 tiledUv = rawUv * m7.xy + m7.zw;

  // Ray-footprint mipmap LOD selection (anisotropy-friendly for U!=V and crisp 1x..200x+ repeat)
  float pixelAngle = (2.0 * uTanHalfFov) / max(uResolution.y, 1.0);
  float worldFootprint = rayDist * pixelAngle / max(ndotV, 0.2);
  float minTile = min(abs(m7.x), abs(m7.y));
  float geoTile = sqrt(max(abs(m7.x * m7.y), 1e-4));
  float effectiveTile = max(mix(minTile, geoTile, 0.35), 0.01);
  float texelFootprint =
    worldFootprint * max(uvWorldScale, 0.01) * effectiveTile * float(max(uTexLayerSize, 64)) *
    (bounce > 0 ? 1.0 : 0.22);
  float mipLod = clamp(log2(max(1.0, texelFootprint)), 0.0, 8.0);

  Material mat;
  mat.albedo = m0.rgb;
  mat.roughness = clamp(m0.a, 0.0, 1.0);
  mat.metalness = clamp(m1.r, 0.0, 1.0);
  mat.transmission = clamp(m1.g, 0.0, 1.0);
  mat.ior = clamp(m1.b, 1.0, 2.5);
  mat.opacity = clamp(m1.a, 0.0, 1.0);
  mat.emissive = m2.rgb;
  mat.doubleSided = m2.a > 0.5;
  mat.ao = 1.0;
  mat.heightSample = 0.5;
  mat.specularColor = clamp(m6.rgb, 0.0, 1.0);
  mat.specularIntensity = clamp(m6.a, 0.0, 1.0);

  // 1. Base Color / Albedo Map (sRGB -> Linear via exact IEC 61966-2-1 EOTF)
  if (m3.x >= -0.25) {
    vec4 bc = sampleTexLayerLod(m3.x, tiledUv, mipLod);
    mat.albedo *= sRGBTransferEOTF(bc.rgb);
    if (bc.a < 0.995 && m4.z < -0.25) {
      mat.opacity *= bc.a;
    }
  }

  // 2. Normal Map + 6. Height Bump Map (Linear data)
  perturbedN = N;
  float normalStrength = clamp(m5.y, 0.0, 3.0);
  if (m3.y >= -0.25 && normalStrength > 0.001) {
    vec3 nSample = sampleTexLayerLod(m3.y, tiledUv, mipLod).xyz * 2.0 - 1.0;
    nSample.xy *= normalStrength;
    perturbedN = normalize(T * nSample.x + B * nSample.y + perturbedN * max(nSample.z, 0.05));
  }

  float heightScale = clamp(m5.w, 0.0, 0.25);
  if (m4.y >= -0.25) {
    float h0 = sampleTexLayerLod(m4.y, tiledUv, mipLod).r;
    mat.heightSample = h0;
    if (heightScale > 0.0005) {
      float texStep = (1.0 / float(max(uTexLayerSize, 64))) * exp2(mipLod * 0.5);
      float hu = sampleTexLayerLod(m4.y, tiledUv + vec2(texStep, 0.0), mipLod).r;
      float hv = sampleTexLayerLod(m4.y, tiledUv + vec2(0.0, texStep), mipLod).r;
      float bumpGain = heightScale * 20.0;
      perturbedN = normalize(perturbedN - (T * (hu - h0) + B * (hv - h0)) * bumpGain);
    }
  }

  // 3. Roughness Map (Linear, glTF green channel convention)
  if (m3.z >= -0.25) {
    float rTex = sampleTexLayerLod(m3.z, tiledUv, mipLod).g;
    mat.roughness = clamp(mat.roughness * rTex, 0.0, 1.0);
  }

  // 4. Metallic Map (Linear, glTF blue channel convention)
  if (m3.w >= -0.25) {
    float mTex = sampleTexLayerLod(m3.w, tiledUv, mipLod).b;
    mat.metalness = clamp(mat.metalness * mTex, 0.0, 1.0);
  }

  // 5. Ambient Occlusion Map (Linear, red channel)
  if (m4.x >= -0.25) {
    float aoTex = sampleTexLayerLod(m4.x, tiledUv, mipLod).r;
    mat.ao = clamp(1.0 + (aoTex - 1.0) * clamp(m5.z, 0.0, 2.0), 0.0, 1.0);
  }

  // 7. Opacity Map (Linear)
  if (m4.z >= -0.25) {
    vec4 opSample = sampleTexLayerLod(m4.z, tiledUv, mipLod);
    float opVal = opSample.a < 0.99 ? opSample.a : opSample.r;
    mat.opacity = clamp(mat.opacity * opVal, 0.0, 1.0);
  }

  // 8. Emissive Map (sRGB -> Linear)
  // Strictly multiplicative so non-emissive imported materials with an emissiveMap NEVER glow on their own
  if (m4.w >= -0.25) {
    vec3 emTex = sRGBTransferEOTF(sampleTexLayerLod(m4.w, tiledUv, mipLod).rgb);
    mat.emissive *= emTex;
  }

  // 9. Specular Map (Color in sRGB, Intensity scalar in Linear)
  if (m5.x >= -0.25) {
    vec4 spTex = sampleTexLayerLod(m5.x, tiledUv, mipLod);
    mat.specularColor *= sRGBTransferEOTF(spTex.rgb);
    mat.specularIntensity *= max(spTex.a < 0.99 ? spTex.a : dot(spTex.rgb, vec3(0.3333)), 0.0);
  }

  return mat;
}

vec3 safeInvDir(vec3 d) {
  return vec3(
    1.0 / (abs(d.x) > 1e-8 ? d.x : (d.x >= 0.0 ? 1e-8 : -1e-8)),
    1.0 / (abs(d.y) > 1e-8 ? d.y : (d.y >= 0.0 ? 1e-8 : -1e-8)),
    1.0 / (abs(d.z) > 1e-8 ? d.z : (d.z >= 0.0 ? 1e-8 : -1e-8))
  );
}

float intersectAABB(vec3 ro, vec3 invDir, vec3 bMin, vec3 bMax, float tMin, float tMax) {
  vec3 t0s = (bMin - ro) * invDir;
  vec3 t1s = (bMax - ro) * invDir;
  vec3 tSm = min(t0s, t1s);
  vec3 tBg = max(t0s, t1s);
  float tNear = max(tMin, max(tSm.x, max(tSm.y, tSm.z)));
  float tFar = min(tMax, min(tBg.x, min(tBg.y, tBg.z)));
  return (tNear <= tFar) ? tNear : INF_DIST;
}

bool intersectTri(
  vec3 ro,
  vec3 rd,
  int triIdx,
  float tMin,
  float tMax,
  out float outT,
  out float outU,
  out float outV
) {
  int base = triIdx * 7;
  vec4 t0 = fetch1D(uTriTex, base + 0, uTriWidth);
  vec4 t1 = fetch1D(uTriTex, base + 1, uTriWidth);
  vec4 t2 = fetch1D(uTriTex, base + 2, uTriWidth);

  vec3 p0 = t0.xyz;
  vec3 e1 = t1.xyz - p0;
  vec3 e2 = t2.xyz - p0;

  vec3 pvec = cross(rd, e2);
  float det = dot(e1, pvec);
  if (abs(det) < 1e-7) return false;
  float invDet = 1.0 / det;

  vec3 tvec = ro - p0;
  float u = dot(tvec, pvec) * invDet;
  if (u < 0.0 || u > 1.0) return false;

  vec3 qvec = cross(tvec, e1);
  float v = dot(rd, qvec) * invDet;
  if (v < 0.0 || u + v > 1.0) return false;

  float t = dot(e2, qvec) * invDet;
  if (t < tMin || t >= tMax) return false;

  outT = t;
  outU = u;
  outV = v;
  return true;
}

bool intersectScene(vec3 ro, vec3 rd, float tMaxIn, bool includeLights, out HitRecord hit) {
  hit.t = tMaxIn;
  hit.materialIdx = -1;
  hit.isEmissiveLight = false;
  hit.lightEmission = vec3(0.0);
  hit.lightArea = 1.0;
  hit.tangent = vec3(1.0, 0.0, 0.0);
  hit.bitangent = vec3(0.0, 0.0, 1.0);
  hit.uvWorldScale = 1.0;
  hit.triArea = 1.0;
  bool found = false;

  // 1. Studio Ground Disc at y = -0.005 (radius 42m, hidden when Sky Visibility is OFF)
  if (uSkyVisible > 0.5 && abs(rd.y) > 1e-5) {
    float tGround = (-0.005 - ro.y) / rd.y;
    if (tGround > EPS && tGround < hit.t) {
      vec3 gPos = ro + rd * tGround;
      if (dot(gPos.xz, gPos.xz) <= 42.0 * 42.0) {
        hit.t = tGround;
        hit.pos = gPos;
        hit.normal = rd.y < 0.0 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, -1.0, 0.0);
        hit.geomNormal = hit.normal;
        hit.tangent = vec3(1.0, 0.0, 0.0);
        hit.bitangent = vec3(0.0, 0.0, 1.0);
        hit.uv = gPos.xz * 0.25;
        hit.uvWorldScale = 0.25;
        hit.materialIdx = -2;
        hit.frontFace = rd.y < 0.0;
        found = true;
      }
    }
  }

  // 2. Visible Area Lights
  if (includeLights) {
    for (int li = 0; li < 16; li++) {
      if (li >= uLightCount) break;
      int lb = li * 6;
      vec4 l0 = texelFetch(uLightTex, ivec2(lb + 0, 0), 0);
      if (abs(l0.w - 3.0) > 0.2) continue;
      vec4 l1 = texelFetch(uLightTex, ivec2(lb + 1, 0), 0);
      vec4 l2 = texelFetch(uLightTex, ivec2(lb + 2, 0), 0);
      vec4 l3 = texelFetch(uLightTex, ivec2(lb + 3, 0), 0);
      vec3 tanU = texelFetch(uLightTex, ivec2(lb + 4, 0), 0).xyz;
      vec3 tanV = texelFetch(uLightTex, ivec2(lb + 5, 0), 0).xyz;

      vec3 lPos = l0.xyz;
      vec3 lDir = normalize(l1.xyz);
      float denom = dot(rd, lDir);
      if (abs(denom) > 1e-5) {
        float tl = dot(lPos - ro, lDir) / denom;
        if (tl > EPS && tl < hit.t) {
          vec3 p = ro + rd * tl;
          vec3 d = p - lPos;
          float uProj = dot(d, tanU);
          float vProj = dot(d, tanV);
          if (abs(uProj) <= l3.x * 0.5 && abs(vProj) <= l3.y * 0.5) {
            hit.t = tl;
            hit.pos = p;
            hit.normal = denom < 0.0 ? -lDir : lDir;
            hit.geomNormal = hit.normal;
            hit.tangent = tanU;
            hit.bitangent = tanV;
            hit.uv = vec2(uProj / max(l3.x, 0.01) + 0.5, vProj / max(l3.y, 0.01) + 0.5);
            hit.materialIdx = -3;
            hit.frontFace = denom < 0.0;
            hit.isEmissiveLight = true;
            hit.lightEmission = l2.rgb * max(l1.w, 0.1);
            hit.lightArea = max(l3.x, 0.1) * max(l3.y, 0.1);
            found = true;
          }
        }
      }
    }
  }

  if (uInstanceCount <= 0) {
    return found;
  }

  // 3. Two-level BVH (TLAS + BLAS) traversal
  vec3 invRd = safeInvDir(rd);
  int tlasStack[28];
  int tlasSp = 0;
  tlasStack[tlasSp++] = 0;

  int hitTriIdx = -1;
  float hitU = 0.0;
  float hitV = 0.0;
  int hitInstBase = 0;

  for (int iter = 0; iter < 256; iter++) {
    if (tlasSp <= 0) break;
    int nodeIdx = tlasStack[--tlasSp];
    vec4 n0 = fetch1D(uBvhNodesTex, nodeIdx * 2 + 0, uBvhNodesWidth);
    vec4 n1 = fetch1D(uBvhNodesTex, nodeIdx * 2 + 1, uBvhNodesWidth);
    if (intersectAABB(ro, invRd, n0.xyz, n1.xyz, EPS, hit.t) >= hit.t) {
      continue;
    }

    if (n1.w > 0.0) {
      int firstInst = int(n0.w + 0.5);
      int instCount = int(n1.w + 0.5);
      for (int ii = 0; ii < 4; ii++) {
        if (ii >= instCount) break;
        int instIdx = firstInst + ii;
        int instBase = instIdx * 12;
        mat4 invM = fetchMat4(instBase);
        vec3 lRo = (invM * vec4(ro, 1.0)).xyz;
        vec3 lRd = (invM * vec4(rd, 0.0)).xyz;
        vec3 lInvRd = safeInvDir(lRd);

        vec4 iMeta = fetch1D(uInstanceTex, instBase + 11, uInstanceWidth);
        int blasRoot = int(iMeta.x + 0.5);

        int blasStack[40];
        int blasSp = 0;
        blasStack[blasSp++] = blasRoot;

        for (int bIter = 0; bIter < 512; bIter++) {
          if (blasSp <= 0) break;
          int bIdx = blasStack[--blasSp];
          vec4 bn0 = fetch1D(uBvhNodesTex, bIdx * 2 + 0, uBvhNodesWidth);
          vec4 bn1 = fetch1D(uBvhNodesTex, bIdx * 2 + 1, uBvhNodesWidth);
          if (intersectAABB(lRo, lInvRd, bn0.xyz, bn1.xyz, EPS, hit.t) >= hit.t) {
            continue;
          }

          if (bn1.w > 0.0) {
            int firstTri = int(bn0.w + 0.5);
            int triCount = int(bn1.w + 0.5);
            for (int ti = 0; ti < 8; ti++) {
              if (ti >= triCount) break;
              float tt, uu, vv;
              if (intersectTri(lRo, lRd, firstTri + ti, EPS, hit.t, tt, uu, vv)) {
                hit.t = tt;
                hitTriIdx = firstTri + ti;
                hitU = uu;
                hitV = vv;
                hitInstBase = instBase;
                found = true;
              }
            }
          } else {
            int leftIdx = int(bn0.w + 0.5);
            int rightIdx = int(-bn1.w - 1.0 + 0.5);
            if (blasSp < 38) {
              blasStack[blasSp++] = rightIdx;
              blasStack[blasSp++] = leftIdx;
            }
          }
        }
      }
    } else {
      int leftIdx = int(n0.w + 0.5);
      int rightIdx = int(-n1.w - 1.0 + 0.5);
      if (tlasSp < 26) {
        tlasStack[tlasSp++] = rightIdx;
        tlasStack[tlasSp++] = leftIdx;
      }
    }
  }

  if (hitTriIdx >= 0) {
    int tb = hitTriIdx * 7;
    vec4 t0 = fetch1D(uTriTex, tb + 0, uTriWidth);
    vec4 t1 = fetch1D(uTriTex, tb + 1, uTriWidth);
    vec4 t2 = fetch1D(uTriTex, tb + 2, uTriWidth);
    vec4 t3 = fetch1D(uTriTex, tb + 3, uTriWidth);
    vec4 t4 = fetch1D(uTriTex, tb + 4, uTriWidth);
    vec4 t5 = fetch1D(uTriTex, tb + 5, uTriWidth);
    vec4 t6 = fetch1D(uTriTex, tb + 6, uTriWidth);

    float w = 1.0 - hitU - hitV;
    vec2 uv0 = vec2(t0.w, t1.w);
    vec2 uv1 = vec2(t2.w, t3.w);
    vec2 uv2 = vec2(t4.w, t5.w);
    vec2 uv = uv0 * w + uv1 * hitU + uv2 * hitV;

    vec3 localNormal = normalize(t3.xyz * w + t4.xyz * hitU + t5.xyz * hitV);
    mat3 normM = fetchNormalMat3(hitInstBase);
    vec3 worldN = normalize(normM * localNormal);

    vec3 e1Local = t1.xyz - t0.xyz;
    vec3 e2Local = t2.xyz - t0.xyz;
    vec3 faceLocal = cross(e1Local, e2Local);
    vec3 worldGeomN = normalize(normM * faceLocal);

    vec4 iMeta = fetch1D(uInstanceTex, hitInstBase + 11, uInstanceWidth);
    int matBase = int(iMeta.y + 0.5);
    int localMat = int(t6.x + 0.5);

    hit.pos = ro + rd * hit.t;
    hit.uv = uv;
    hit.materialIdx = matBase + localMat;
    hit.isEmissiveLight = false;
    hit.frontFace = dot(rd, worldGeomN) < 0.0;
    hit.geomNormal = hit.frontFace ? worldGeomN : -worldGeomN;
    hit.normal = dot(worldN, hit.geomNormal) >= 0.0 ? worldN : -worldN;

    // World-space tangent frame & UV density per world meter for mipmap LOD
    mat4 worldM = fetchWorldMat4(hitInstBase);
    vec3 wE1 = (worldM * vec4(e1Local, 0.0)).xyz;
    vec3 wE2 = (worldM * vec4(e2Local, 0.0)).xyz;
    float worldDoubleArea = length(cross(wE1, wE2));
    hit.triArea = max(0.5 * worldDoubleArea, 1e-6);
    vec2 dUv1 = uv1 - uv0;
    vec2 dUv2 = uv2 - uv0;
    float uvDet = dUv1.x * dUv2.y - dUv2.x * dUv1.y;
    hit.uvWorldScale = (abs(uvDet) > 1e-8 && worldDoubleArea > 1e-8)
      ? sqrt(abs(uvDet) / worldDoubleArea)
      : 1.0;
    if (abs(uvDet) > 1e-6) {
      float invUvDet = 1.0 / uvDet;
      vec3 localT = (e1Local * dUv2.y - e2Local * dUv1.y) * invUvDet;
      vec3 localB = (e2Local * dUv1.x - e1Local * dUv2.x) * invUvDet;
      vec3 worldT = (worldM * vec4(localT, 0.0)).xyz;
      vec3 worldB = (worldM * vec4(localB, 0.0)).xyz;
      worldT = worldT - hit.normal * dot(worldT, hit.normal);
      float tLen = length(worldT);
      if (tLen > 1e-5) {
        hit.tangent = worldT / tLen;
        worldB = worldB - hit.normal * dot(worldB, hit.normal);
        worldB = worldB - hit.tangent * dot(worldB, hit.tangent);
        float bLen = length(worldB);
        if (bLen > 1e-5) {
          hit.bitangent = worldB / bLen;
        } else {
          hit.bitangent = normalize(cross(hit.normal, hit.tangent) * (uvDet < 0.0 ? -1.0 : 1.0));
        }
      } else {
        buildONB(hit.normal, hit.tangent, hit.bitangent);
      }
    } else {
      buildONB(hit.normal, hit.tangent, hit.bitangent);
    }
  }

  return found;
}

bool isOccluded(vec3 ro, vec3 rd, float maxDist) {
  HitRecord shadowHit;
  return intersectScene(ro, rd, maxDist - EPS * 2.0, false, shadowHit);
}

// --- Synchronized Sky Dome / Equirectangular HDRI / Clouds / Fog ---
float skyHash3(vec3 p) {
  return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
}

float skyHash2(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float skyNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash2(i), skyHash2(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash2(i + vec2(0.0, 1.0)), skyHash2(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * skyNoise2(p);
    p *= 2.03;
    a *= 0.5;
  }
  return s;
}

vec3 evalEnvironment(vec3 rd, bool includeSunDisc) {
  vec3 col;
  if (uWorldEnvMode == 1) {
    float c = cos(uWorldEnvRotation);
    float s = sin(uWorldEnvRotation);
    vec3 rDir = vec3(rd.x * c - rd.z * s, rd.y, rd.x * s + rd.z * c);
    float u = atan(rDir.z, rDir.x) / (2.0 * PI) + 0.5;
    float v = clamp(asin(clamp(rDir.y, -1.0, 1.0)) * INV_PI + 0.5, 0.001, 0.999);
    return texture(uWorldEnvTex, vec2(u, v)).rgb * uEnvIntensity;
  }

  float elev = clamp(rd.y, -1.0, 1.0);
  if (elev >= 0.0) {
    col = mix(uHorizonColor, uZenithColor, pow(elev, 0.45));
  } else {
    col = mix(uHorizonColor * 0.65, uNadirColor, pow(-elev, 0.55));
  }

  float sunDot = dot(rd, normalize(uSunDir));
  float sunHaloVis = smoothstep(-6.0, 8.0, uSunElevation);
  float sunGlow = pow(max(0.0, sunDot), 10.0) * (0.35 + uTwilightFactor * 0.75);
  col += uSunColor * sunGlow * sunHaloVis;

  if (includeSunDisc && uSunDir.y > -0.04) {
    float sunDisc = smoothstep(0.9985, 0.9996, sunDot) * smoothstep(-2.0, 4.0, uSunElevation);
    col += uSunColor * sunDisc * (16.0 * uCloudAtten);
  }

  if (uMoonIntensity > 0.01 && uMoonDir.y > -0.02) {
    float moonDot = dot(rd, normalize(uMoonDir));
    float moonDisc = smoothstep(0.9988, 0.9995, moonDot);
    float moonHalo = pow(max(0.0, moonDot), 48.0) * 0.35;
    col += uMoonColor * (moonDisc * 4.2 + moonHalo);
  }

  if (uStarVisibility > 0.01 && rd.y > 0.02) {
    vec3 gridP = floor(rd * 170.0);
    float h = skyHash3(gridP);
    float thresh = 1.0 - 0.0085 * uStarDensity;
    if (h > thresh) {
      float sb = ((h - thresh) / max(1e-4, 1.0 - thresh)) * 2.8 * uStarVisibility * smoothstep(0.02, 0.25, rd.y);
      col += vec3(0.9, 0.95, 1.1) * sb;
    }
  }

  if (uCloudsEnabled > 0.5 && uCloudDensity > 0.01 && uCloudCoverage > 0.01 && rd.y > 0.01) {
    float altitude = 1.15 + uCloudAltitude * 2.4;
    float invY = altitude / max(0.045, rd.y);
    vec2 cUv = vec2(rd.x * invY * 0.35 + uCloudOffset, rd.z * invY * 0.35 + uCloudOffset * 0.6);
    float n = skyFbm(cUv);
    float covThresh = 1.0 - uCloudCoverage * 0.85;
    float mask = smoothstep(covThresh - 0.16, covThresh + 0.24, n) * uCloudDensity * smoothstep(0.01, 0.16, rd.y);
    float sunLightMix = 0.55 + 0.45 * max(0.0, sunDot);
    vec3 cloudCol = uCloudTint * sunLightMix * (0.45 + 0.85 * uDayFactor);
    col = mix(col, cloudCol, mask);
  }

  return col * uEnvIntensity;
}

float computeRayFogFactor(vec3 ro, vec3 rd, float distanceHit) {
  if (uFogEnabled < 0.5 || uFogDensity <= 0.0001 || distanceHit <= uFogStart) return 0.0;
  float span = max(1.0, uFogEnd - uFogStart);
  float distOver = min(distanceHit - uFogStart, span * 4.0);
  float midY = ro.y + rd.y * min(distanceHit, uFogEnd) * 0.5;
  float heightAtten = exp(-max(0.0, midY) * uHeightFog * 0.38);
  float opticalDepth = uFogDensity * distOver * (0.35 + 0.65 * heightAtten);
  float rangeFactor = smoothstep(uFogStart, uFogEnd, distanceHit);
  return clamp(1.0 - exp(-opticalDepth) * (1.0 - rangeFactor * 0.45), 0.0, 0.94);
}

vec3 sampleCosineHemisphere(vec2 u, vec3 n) {
  float phi = 2.0 * PI * u.x;
  float cosTheta = sqrt(max(0.0, 1.0 - u.y));
  float sinTheta = sqrt(max(0.0, u.y));
  vec3 t, b;
  buildONB(n, t, b);
  return normalize(t * (cos(phi) * sinTheta) + b * (sin(phi) * sinTheta) + n * cosTheta);
}

vec3 sampleGGXHalfVec(vec2 u, vec3 n, float alpha) {
  float a2 = alpha * alpha;
  float phi = 2.0 * PI * u.x;
  float cosTheta = sqrt(max(0.0, (1.0 - u.y) / (1.0 + (a2 - 1.0) * u.y)));
  float sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
  vec3 t, b;
  buildONB(n, t, b);
  return normalize(t * (cos(phi) * sinTheta) + b * (sin(phi) * sinTheta) + n * cosTheta);
}

float distributionGGX(float NdotH, float alpha) {
  float a2 = alpha * alpha;
  float d = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-6);
}

float smithG1(float NdotX, float k) {
  return NdotX / max(NdotX * (1.0 - k) + k, 1e-6);
}

float geometrySmith(float NdotV, float NdotL, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  return smithG1(NdotV, k) * smithG1(NdotL, k);
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosTheta, 0.0, 1.0), 5.0);
}

float fresnelDielectric(float cosI, float etaI, float etaT) {
  float r0 = (etaI - etaT) / (etaI + etaT);
  r0 = r0 * r0;
  return r0 + (1.0 - r0) * pow(clamp(1.0 - abs(cosI), 0.0, 1.0), 5.0);
}

vec3 computeMaterialF0(Material mat) {
  float f0Ratio = (mat.ior - 1.0) / (mat.ior + 1.0);
  float dielectricScalar = f0Ratio * f0Ratio * mat.specularIntensity;
  vec3 dielectricF0 = clamp(vec3(dielectricScalar) * mat.specularColor, 0.0, 1.0);
  return mix(dielectricF0, mat.albedo, mat.metalness);
}

vec3 evalPBRBsdf(vec3 N, vec3 V, vec3 L, Material mat, out float outPdf) {
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.0);
  if (NdotL <= 0.0 || NdotV <= 0.0) {
    outPdf = 0.0;
    return vec3(0.0);
  }

  float rClamped = max(mat.roughness, 0.025);
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float VdotH = max(dot(V, H), 0.0);

  vec3 F0 = computeMaterialF0(mat);
  vec3 F = fresnelSchlick(VdotH, F0);

  float alpha = rClamped * rClamped;
  float D = distributionGGX(NdotH, alpha);
  float G = geometrySmith(NdotV, NdotL, rClamped);

  vec3 spec = (D * G * F) / max(4.0 * NdotV * NdotL, 1e-5);
  vec3 kD = (1.0 - F) * (1.0 - mat.metalness) * (1.0 - mat.transmission);
  vec3 diff = kD * mat.albedo * INV_PI;

  float specProb = clamp(
    mix(0.25, 0.9, mat.metalness + (1.0 - rClamped) * 0.4 + mat.specularIntensity * 0.12),
    0.1,
    0.95
  );
  float diffPdf = NdotL * INV_PI;
  float specPdf = (D * NdotH) / max(4.0 * VdotH, 1e-5);
  outPdf = mix(diffPdf, specPdf, specProb);

  return diff + spec;
}

float evalEnvPdf(vec3 rd) {
  if (uWorldEnvCdfValid == 0) return 0.0;
  float c = cos(uWorldEnvRotation);
  float s = sin(uWorldEnvRotation);
  vec3 rDir = vec3(rd.x * c - rd.z * s, rd.y, rd.x * s + rd.z * c);
  float u = fract(atan(rDir.z, rDir.x) / (2.0 * PI) + 0.5);
  float v = clamp(asin(clamp(rDir.y, -1.0, 1.0)) * INV_PI + 0.5, 0.0005, 0.9995);
  int cdfW = max(1, int(uWorldEnvCdfSize.x + 0.5));
  int cdfH = max(1, int(uWorldEnvCdfSize.y + 0.5));
  int x = clamp(int(floor(u * float(cdfW))), 0, cdfW - 1);
  int y = clamp(int(floor(v * float(cdfH))), 0, cdfH - 1);
  return max(1e-6, texelFetch(uWorldEnvCdfTex, ivec2(x, y), 0).g);
}

vec3 sampleEnvironmentHdriNEE(HitRecord hit, vec3 N, vec3 V, Material mat, inout uint rng) {
  if (uWorldEnvMode != 1 || uWorldEnvCdfValid == 0) return vec3(0.0);

  int cdfW = max(1, int(uWorldEnvCdfSize.x + 0.5));
  int cdfH = max(1, int(uWorldEnvCdfSize.y + 0.5));
  float xi1 = rand01(rng);
  float xi2 = rand01(rng);

  int rLo = 0;
  int rHi = cdfH - 1;
  for (int i = 0; i < 8; i++) {
    if (rLo >= rHi) break;
    int mid = (rLo + rHi) >> 1;
    float cdfVal = texelFetch(uWorldEnvCdfTex, ivec2(mid, cdfH), 0).r;
    if (cdfVal < xi1) {
      rLo = mid + 1;
    } else {
      rHi = mid;
    }
  }
  int rowY = rLo;
  float prevMarg = rowY > 0 ? texelFetch(uWorldEnvCdfTex, ivec2(rowY - 1, cdfH), 0).r : 0.0;
  float curMarg = texelFetch(uWorldEnvCdfTex, ivec2(rowY, cdfH), 0).r;
  float fracY = clamp((xi1 - prevMarg) / max(curMarg - prevMarg, 1e-6), 0.0, 1.0);
  float v = clamp((float(rowY) + fracY) / float(cdfH), 0.0005, 0.9995);

  int cLo = 0;
  int cHi = cdfW - 1;
  for (int i = 0; i < 8; i++) {
    if (cLo >= cHi) break;
    int mid = (cLo + cHi) >> 1;
    float cdfVal = texelFetch(uWorldEnvCdfTex, ivec2(mid, rowY), 0).r;
    if (cdfVal < xi2) {
      cLo = mid + 1;
    } else {
      cHi = mid;
    }
  }
  int colX = cLo;
  float prevCond = colX > 0 ? texelFetch(uWorldEnvCdfTex, ivec2(colX - 1, rowY), 0).r : 0.0;
  float curCond = texelFetch(uWorldEnvCdfTex, ivec2(colX, rowY), 0).r;
  float fracX = clamp((xi2 - prevCond) / max(curCond - prevCond, 1e-6), 0.0, 1.0);
  float u = (float(colX) + fracX) / float(cdfW);

  float theta = (1.0 - v) * PI;
  float sinTheta = max(1e-4, sin(theta));
  float phi = (u - 0.5) * 2.0 * PI;
  vec3 rDir = vec3(sinTheta * cos(phi), cos(theta), sinTheta * sin(phi));

  float c = cos(uWorldEnvRotation);
  float s = sin(uWorldEnvRotation);
  vec3 L = normalize(vec3(rDir.x * c + rDir.z * s, rDir.y, -rDir.x * s + rDir.z * c));

  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);

  vec3 origin = hit.pos + hit.geomNormal * EPS * 2.0;
  if (isOccluded(origin, L, 180.0)) return vec3(0.0);

  float envPdf = max(1e-6, texelFetch(uWorldEnvCdfTex, ivec2(colX, rowY), 0).g);
  vec3 envRad = evalEnvironment(L, true);

  float bsdfPdf = 0.0;
  vec3 f = evalPBRBsdf(N, V, L, mat, bsdfPdf);
  if (bsdfPdf <= 1e-6) return vec3(0.0);

  float misW = (envPdf * envPdf) / max(envPdf * envPdf + bsdfPdf * bsdfPdf, 1e-6);
  return min(f * envRad * NdotL * misW * mat.ao / envPdf, vec3(32.0));
}

// --- Direct Light NEE + MIS ---
vec3 sampleDirectLight(HitRecord hit, vec3 N, vec3 V, Material mat, inout uint rng) {
  if (uLightCount <= 0) return vec3(0.0);

  int lightIdx = min(uLightCount - 1, int(rand01(rng) * float(uLightCount)));
  float lightPickPdf = 1.0 / float(uLightCount);

  int lb = lightIdx * 6;
  vec4 l0 = texelFetch(uLightTex, ivec2(lb + 0, 0), 0);
  vec4 l1 = texelFetch(uLightTex, ivec2(lb + 1, 0), 0);
  vec4 l2 = texelFetch(uLightTex, ivec2(lb + 2, 0), 0);
  vec4 l3 = texelFetch(uLightTex, ivec2(lb + 3, 0), 0);

  float lType = l0.w;
  vec3 lColor = l2.rgb;
  float lIntensity = l1.w;
  float lRange = max(l2.w, 1.0);
  float softness = max(l3.z, 0.01);
  bool castShadow = l3.w > 0.5;

  vec3 origin = hit.pos + hit.geomNormal * EPS * 2.0;
  vec3 L;
  float dist = 1000.0;
  vec3 radiance = vec3(0.0);
  float lightPdf = 1.0;

  if (lType < 0.5) {
    vec2 u = rand2(rng);
    float z = 1.0 - 2.0 * u.x;
    float r = sqrt(max(0.0, 1.0 - z * z));
    float phi = 2.0 * PI * u.y;
    vec3 jitter = vec3(r * cos(phi), r * sin(phi), z) * softness;
    vec3 targetPos = l0.xyz + jitter;
    vec3 toL = targetPos - origin;
    dist = length(toL);
    if (lRange > 0.0 && dist > lRange) return vec3(0.0);
    L = toL / max(dist, 1e-5);
    float atten = 1.0 / max(dist * dist, 0.01);
    if (lRange > 0.0) {
      float ratio = dist / lRange;
      float rf = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
      atten *= rf * rf;
    }
    radiance = lColor * lIntensity * atten;
    lightPdf = lightPickPdf;
  } else if (lType < 1.5) {
    vec3 sunDir = normalize(-l1.xyz);
    vec3 t, b;
    buildONB(sunDir, t, b);
    vec2 u = rand2(rng);
    float rad = softness * sqrt(u.x);
    float ang = 2.0 * PI * u.y;
    L = normalize(sunDir + t * (rad * cos(ang)) + b * (rad * sin(ang)));
    dist = 150.0;
    radiance = lColor * lIntensity;
    lightPdf = lightPickPdf;
  } else if (lType < 2.5) {
    vec3 spotForward = normalize(l1.xyz);
    vec2 u = rand2(rng);
    float ang = 2.0 * PI * u.x;
    float rad = softness * sqrt(u.y);
    vec3 st, sb;
    buildONB(spotForward, st, sb);
    vec3 lightSample = l0.xyz + st * (rad * cos(ang)) + sb * (rad * sin(ang));
    vec3 toL = lightSample - origin;
    dist = length(toL);
    if (lRange > 0.0 && dist > lRange) return vec3(0.0);
    L = toL / max(dist, 1e-5);

    float cosAngle = dot(-L, spotForward);
    float cosOuter = l3.x;
    float outerAngle = acos(clamp(cosOuter, -1.0, 1.0));
    float penumbra = clamp(l3.y, 0.0, 1.0);
    float cosInner = cos(outerAngle * (1.0 - penumbra));
    float spotFactor = smoothstep(cosOuter, max(cosInner, cosOuter + 1e-4), cosAngle);
    if (spotFactor <= 0.001) return vec3(0.0);

    float atten = 1.0 / max(dist * dist, 0.01);
    if (lRange > 0.0) {
      float ratio = dist / lRange;
      float rf = clamp(1.0 - ratio * ratio * ratio * ratio, 0.0, 1.0);
      atten *= rf * rf;
    }
    radiance = lColor * lIntensity * atten * spotFactor;
    lightPdf = lightPickPdf;
  } else {
    vec3 tanU = texelFetch(uLightTex, ivec2(lb + 4, 0), 0).xyz;
    vec3 tanV = texelFetch(uLightTex, ivec2(lb + 5, 0), 0).xyz;
    float w = max(l3.x, 0.1);
    float h = max(l3.y, 0.1);
    float area = w * h;

    vec2 u = rand2(rng) - 0.5;
    vec3 samplePt = l0.xyz + tanU * (u.x * w) + tanV * (u.y * h);
    vec3 toL = samplePt - origin;
    dist = length(toL);
    L = toL / max(dist, 1e-5);

    vec3 lightNormal = normalize(l1.xyz);
    float cosLight = abs(dot(lightNormal, -L));
    if (cosLight <= 1e-4) return vec3(0.0);

    float areaPdf = (dist * dist) / max(area * cosLight, 1e-5);
    lightPdf = lightPickPdf * areaPdf;
    radiance = lColor * lIntensity;
  }

  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);

  if (castShadow && isOccluded(origin, L, dist)) {
    return vec3(0.0);
  }

  float bsdfPdf = 0.0;
  vec3 f = evalPBRBsdf(N, V, L, mat, bsdfPdf);

  float misWeight = (lType > 2.5)
    ? (lightPdf * lightPdf) / max(lightPdf * lightPdf + bsdfPdf * bsdfPdf, 1e-6)
    : 1.0;

  return f * radiance * NdotL * misWeight / max(lightPdf, 1e-5);
}

// --- Emissive Mesh Triangle NEE + Power Heuristic MIS ---
vec3 sampleEmissiveMeshNEE(HitRecord hit, vec3 N, vec3 V, Material mat, inout uint rng) {
  if (uEmissiveTriCount <= 0 || uEmissiveTotalPower <= 1e-6) return vec3(0.0);

  float xi = rand01(rng);
  int lo = 0;
  int hi = uEmissiveTriCount - 1;
  for (int i = 0; i < 14; i++) {
    if (lo >= hi) break;
    int mid = (lo + hi) >> 1;
    float cdfVal = fetch1D(uEmissiveTriTex, mid * 5 + 1, uEmissiveTriWidth).w;
    if (cdfVal < xi) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  int eb = lo * 5;
  vec4 et0 = fetch1D(uEmissiveTriTex, eb + 0, uEmissiveTriWidth);
  vec4 et1 = fetch1D(uEmissiveTriTex, eb + 1, uEmissiveTriWidth);
  vec4 et2 = fetch1D(uEmissiveTriTex, eb + 2, uEmissiveTriWidth);
  vec4 et3 = fetch1D(uEmissiveTriTex, eb + 3, uEmissiveTriWidth);
  vec4 et4 = fetch1D(uEmissiveTriTex, eb + 4, uEmissiveTriWidth);

  vec2 ru = rand2(rng);
  float sqrU = sqrt(ru.x);
  float b0 = 1.0 - sqrU;
  float b1 = sqrU * (1.0 - ru.y);
  float b2 = sqrU * ru.y;

  vec3 p0 = et0.xyz;
  vec3 p1 = et1.xyz;
  vec3 p2 = et2.xyz;
  vec3 samplePos = p0 * b0 + p1 * b1 + p2 * b2;

  vec3 origin = hit.pos + hit.geomNormal * EPS * 2.0;
  vec3 toL = samplePos - origin;
  float dist = length(toL);
  if (dist <= EPS * 5.0) return vec3(0.0);
  vec3 L = toL / dist;

  float NdotL = max(dot(N, L), 0.0);
  if (NdotL <= 0.0) return vec3(0.0);

  vec3 triCross = cross(p1 - p0, p2 - p0);
  float triCrossLen = length(triCross);
  if (triCrossLen <= 1e-7) return vec3(0.0);
  vec3 triN = triCross / triCrossLen;
  bool doubleSided = et4.w > 0.5;
  float cosLight = doubleSided ? abs(dot(triN, -L)) : max(dot(triN, -L), 0.0);
  if (cosLight <= 1e-4) return vec3(0.0);

  if (isOccluded(origin, L, dist - EPS * 4.0)) return vec3(0.0);

  int matIdx = int(et2.w + 0.5);
  int matBase = matIdx * 8;
  vec4 m2 = fetch1D(uMaterialTex, matBase + 2, uMaterialWidth);
  vec4 m4 = fetch1D(uMaterialTex, matBase + 4, uMaterialWidth);
  vec4 m7 = fetch1D(uMaterialTex, matBase + 7, uMaterialWidth);
  vec3 em = m2.rgb;
  if (m4.w >= -0.25) {
    vec2 triUv = et3.xy * b0 + et3.zw * b1 + et4.xy * b2;
    vec2 tiledUv = triUv * m7.xy + m7.zw;
    em *= sRGBTransferEOTF(sampleTexLayerLod(m4.w, tiledUv, 1.0).rgb);
  }
  if (dot(em, vec3(1.0)) <= 1e-4) return vec3(0.0);

  float triArea = max(et0.w, 1e-6);
  float triPower = max(et4.z, 1e-6);
  float pickPdf = triPower / max(uEmissiveTotalPower, 1e-6);
  float lightPdf = pickPdf * (dist * dist) / max(triArea * cosLight, 1e-5);

  float bsdfPdf = 0.0;
  vec3 f = evalPBRBsdf(N, V, L, mat, bsdfPdf);
  if (bsdfPdf <= 1e-6) return vec3(0.0);

  float misW = (lightPdf * lightPdf) / max(lightPdf * lightPdf + bsdfPdf * bsdfPdf, 1e-6);
  return min(f * em * NdotL * misW / max(lightPdf, 1e-5), vec3(48.0));
}

void main() {
  ivec2 localPx = ivec2(gl_FragCoord.xy);
  vec2 fullPx = uTileOrigin + gl_FragCoord.xy;
  ivec2 seedPx = ivec2(fullPx);
  uint rng = uint(seedPx.x) * 1973u + uint(seedPx.y) * 9277u + uint(uSampleIndex + 1) * 26699u;
  pcgHash(rng);

  vec2 jitter = rand2(rng) - 0.5;
  vec2 ndc = ((fullPx + jitter) / uResolution) * 2.0 - 1.0;

  vec3 rd = normalize(
    uCamForward +
    uCamRight * (ndc.x * uAspect * uTanHalfFov) +
    uCamUp * (ndc.y * uTanHalfFov)
  );
  vec3 ro = uCamPos;

  if (uDofEnabled > 0.5) {
    vec2 lensUv = rand2(rng);
    float r = uDofAperture * sqrt(lensUv.x);
    float theta = 2.0 * PI * lensUv.y;
    vec3 lensOffset = (uCamRight * cos(theta) + uCamUp * sin(theta)) * r;
    vec3 focalPt = ro + rd * uDofFocus;
    ro += lensOffset;
    rd = normalize(focalPt - ro);
  }

  vec3 throughput = vec3(1.0);
  vec3 radiance = vec3(0.0);
  float prevBsdfPdf = 1.0;
  bool prevSpecularBounce = true;
  vec3 prevShadingN = vec3(0.0, 1.0, 0.0);
  float primaryHitDist = -1.0;
  vec3 primaryRo = ro;
  vec3 primaryRd = rd;

  for (int bounce = 0; bounce < 7; bounce++) {
    if (bounce >= uMaxBounces) break;

    HitRecord hit;
    bool hitSomething = intersectScene(ro, rd, INF_DIST, true, hit);
    if (!hitSomething) {
      if (uDebugMode > 0 && bounce == 0) {
        radiance = vec3(0.04, 0.05, 0.08);
        break;
      }
      if (bounce == 0 && uSkyVisible < 0.5) {
        radiance += throughput * uBackgroundColor;
        break;
      }
      if (bounce > 0 && uEnvLightingEnabled < 0.5) {
        break;
      }
      vec3 skyCol = evalEnvironment(rd, bounce == 0 || prevSpecularBounce);
      if (bounce == 0 && uFogEnabled > 0.5 && uFogDensity > 0.0001) {
        float horizonBand = exp(-abs(rd.y) * mix(5.0, 14.0, uHeightFog));
        float fogMix = clamp(horizonBand * (0.35 + uFogDensity * 18.0), 0.0, 0.92);
        skyCol = mix(skyCol, uFogColor, fogMix);
      }
      float envMisW = 1.0;
      if (bounce > 0 && !prevSpecularBounce) {
        if (uWorldEnvMode == 1 && uWorldEnvCdfValid == 1) {
          float envPdf = evalEnvPdf(rd);
          envMisW = (prevBsdfPdf * prevBsdfPdf) / max(prevBsdfPdf * prevBsdfPdf + envPdf * envPdf, 1e-6);
        } else if (uWorldEnvMode == 0) {
          float skyPdf = max(dot(prevShadingN, rd), 0.0) * INV_PI;
          envMisW = (prevBsdfPdf * prevBsdfPdf) / max(prevBsdfPdf * prevBsdfPdf + skyPdf * skyPdf, 1e-6);
        }
      }
      radiance += throughput * skyCol * envMisW;
      break;
    }
    if (bounce == 0 && primaryHitDist < 0.0) {
      primaryHitDist = hit.t;
    }

    if (hit.isEmissiveLight) {
      if (uDebugMode > 0) {
        radiance = uDebugMode == 7 ? hit.lightEmission : vec3(1.0);
        break;
      }
      float misW = 1.0;
      if (bounce > 0 && !prevSpecularBounce && uLightCount > 0) {
        float cosL = max(abs(dot(hit.geomNormal, -rd)), 1e-4);
        float lightPickPdf = 1.0 / float(uLightCount);
        float areaPdf = lightPickPdf * (hit.t * hit.t) / max(hit.lightArea * cosL, 1e-5);
        misW = (prevBsdfPdf * prevBsdfPdf) / max(prevBsdfPdf * prevBsdfPdf + areaPdf * areaPdf, 1e-6);
      }
      radiance += throughput * hit.lightEmission * misW;
      break;
    }

    Material mat;
    vec3 shadingN = hit.normal;
    if (hit.materialIdx == -2) {
      // Exact linear value matching #0f1422 studio floor disc
      mat.albedo = vec3(0.00518, 0.00699, 0.01599);
      mat.roughness = 0.92;
      mat.metalness = 0.05;
      mat.transmission = 0.0;
      mat.ior = 1.5;
      mat.opacity = 1.0;
      mat.emissive = vec3(0.0);
      mat.ao = 1.0;
      mat.heightSample = 0.5;
      mat.specularColor = vec3(1.0);
      mat.specularIntensity = 0.5;
      mat.doubleSided = true;
    } else {
      mat = loadMaterialAndPerturbNormal(
        hit.materialIdx,
        hit.uv,
        hit.uvWorldScale,
        hit.t,
        abs(dot(rd, hit.normal)),
        bounce,
        hit.tangent,
        hit.bitangent,
        hit.normal,
        shadingN
      );
    }

    // Stochastic Alpha / Opacity Map Cutout Pass-Through
    if (mat.opacity < 0.995 && rand01(rng) > mat.opacity) {
      ro = hit.pos + rd * EPS * 3.0;
      continue;
    }

    if (uDebugMode > 0) {
      if (uDebugMode == 1) {
        radiance = mat.albedo;
      } else if (uDebugMode == 2) {
        radiance = shadingN * 0.5 + 0.5;
      } else if (uDebugMode == 3) {
        radiance = vec3(mat.roughness);
      } else if (uDebugMode == 4) {
        radiance = vec3(mat.metalness);
      } else if (uDebugMode == 5) {
        radiance = vec3(mat.ao);
      } else if (uDebugMode == 6) {
        radiance = vec3(mat.heightSample);
      } else {
        radiance = mat.emissive;
      }
      break;
    }

    if (dot(mat.emissive, vec3(1.0)) > 1e-4 && (hit.frontFace || mat.doubleSided)) {
      float emMisW = 1.0;
      if (bounce > 0 && !prevSpecularBounce && uEmissiveTriCount > 0 && uEmissiveTotalPower > 1e-6 && hit.materialIdx >= 0) {
        vec3 m2Em = fetch1D(uMaterialTex, hit.materialIdx * 8 + 2, uMaterialWidth).rgb;
        float triLum = max(1e-4, dot(m2Em, vec3(0.2126, 0.7152, 0.0722)));
        float triPower = triLum * hit.triArea * PI * (mat.doubleSided ? 2.0 : 1.0);
        float cosL = max(abs(dot(hit.geomNormal, -rd)), 1e-4);
        float lightPdf = (triPower / max(uEmissiveTotalPower, 1e-6)) * (hit.t * hit.t) / max(hit.triArea * cosL, 1e-5);
        emMisW = (prevBsdfPdf * prevBsdfPdf) / max(prevBsdfPdf * prevBsdfPdf + lightPdf * lightPdf, 1e-6);
      }
      radiance += throughput * mat.emissive * emMisW;
    }

    vec3 V = -rd;
    vec3 N = shadingN;
    prevShadingN = N;
    float rClamped = max(mat.roughness, 0.025);

    if (mat.transmission > 0.05 && rand01(rng) < mat.transmission) {
      float etaI = hit.frontFace ? 1.0 : mat.ior;
      float etaT = hit.frontFace ? mat.ior : 1.0;
      float eta = etaI / etaT;
      float cosI = clamp(dot(V, N), 0.0, 1.0);
      float F = fresnelDielectric(cosI, etaI, etaT);

      vec3 scatterDir;
      vec3 refractDir = refract(rd, N, eta);
      if (length(refractDir) < 1e-4 || rand01(rng) < F) {
        vec3 H = sampleGGXHalfVec(rand2(rng), N, rClamped * rClamped);
        scatterDir = reflect(rd, H);
        ro = hit.pos + hit.geomNormal * EPS * 2.0;
      } else {
        vec3 H = sampleGGXHalfVec(rand2(rng), N, rClamped * rClamped);
        vec3 microRefract = refract(rd, H, eta);
        scatterDir = length(microRefract) > 1e-4 ? normalize(microRefract) : normalize(refractDir);
        ro = hit.pos - hit.geomNormal * EPS * 2.5;
        throughput *= mix(vec3(1.0), max(mat.albedo, vec3(0.15)), 0.45);
      }
      rd = normalize(scatterDir);
      prevSpecularBounce = true;
      prevBsdfPdf = 1.0;
      continue;
    }

    radiance += throughput * sampleDirectLight(hit, N, V, mat, rng);
    if (uEmissiveTriCount > 0 && uEmissiveTotalPower > 1e-6) {
      radiance += throughput * sampleEmissiveMeshNEE(hit, N, V, mat, rng);
    }

    if (uEnvLightingEnabled > 0.5) {
      if (uWorldEnvMode == 1 && uWorldEnvCdfValid == 1) {
        radiance += throughput * sampleEnvironmentHdriNEE(hit, N, V, mat, rng);
      } else if (uWorldEnvMode == 0) {
        // 1. Procedural Sky Dome cosine-hemisphere NEE (soft sky fill from Sample 1 + MIS)
        vec3 skyL = sampleCosineHemisphere(rand2(rng), N);
        float skyNdotL = max(dot(N, skyL), 0.0);
        float skyPickPdf = skyNdotL * INV_PI;
        if (skyNdotL > 0.0 && skyPickPdf > 1e-5) {
          vec3 sOrigin = hit.pos + hit.geomNormal * EPS * 2.0;
          if (!isOccluded(sOrigin, skyL, 180.0)) {
            vec3 skyRad = evalEnvironment(skyL, false);
            float skyBsdfPdf = 0.0;
            vec3 fDome = evalPBRBsdf(N, V, skyL, mat, skyBsdfPdf);
            if (skyBsdfPdf > 1e-6) {
              float skyMis = (skyPickPdf * skyPickPdf) / max(skyPickPdf * skyPickPdf + skyBsdfPdf * skyBsdfPdf, 1e-6);
              radiance += throughput * min(fDome * skyRad * skyNdotL * skyMis * mat.ao / skyPickPdf, vec3(16.0));
            }
          }
        }

        // 2. Analytical Sun / Moon disc NEE with unified intensity scaling
        if (uSunIntensity > 0.01 || uMoonIntensity > 0.01) {
          bool useSun = uSunIntensity >= uMoonIntensity;
          vec3 domDir = normalize(useSun ? uSunDir : uMoonDir);
          vec3 domCol = useSun ? uSunColor : uMoonColor;
          float domInt = (useSun ? uSunIntensity : uMoonIntensity) * max(uSunDirectScale, 0.0);
          if (domDir.y > -0.02 && domInt > 0.005) {
            vec3 st, sb;
            buildONB(domDir, st, sb);
            vec2 su = rand2(rng);
            float sRad = 0.025 * sqrt(su.x);
            float sAng = 2.0 * PI * su.y;
            vec3 sL = normalize(domDir + st * (sRad * cos(sAng)) + sb * (sRad * sin(sAng)));
            float sNdotL = max(dot(N, sL), 0.0);
            if (sNdotL > 0.0) {
              vec3 sOrigin = hit.pos + hit.geomNormal * EPS * 2.0;
              if (!isOccluded(sOrigin, sL, 180.0)) {
                float dummyPdf = 0.0;
                vec3 fSky = evalPBRBsdf(N, V, sL, mat, dummyPdf);
                radiance += throughput * fSky * domCol * domInt * sNdotL;
              }
            }
          }
        }
      }
    }

    float specProb = clamp(
      mix(0.25, 0.9, mat.metalness + (1.0 - rClamped) * 0.4 + mat.specularIntensity * 0.12),
      0.1,
      0.95
    );
    vec3 F0 = computeMaterialF0(mat);
    vec3 nextDir;
    float alpha = rClamped * rClamped;

    if (rand01(rng) < specProb) {
      vec3 H = sampleGGXHalfVec(rand2(rng), N, alpha);
      nextDir = reflect(-V, H);
      if (dot(nextDir, N) <= 0.0) break;

      float NdotL = max(dot(N, nextDir), 0.0);
      float NdotV = max(dot(N, V), 1e-4);
      float NdotH = max(dot(N, H), 1e-4);
      float VdotH = max(dot(V, H), 1e-4);
      vec3 F = fresnelSchlick(VdotH, F0);
      float G = geometrySmith(NdotV, NdotL, rClamped);
      throughput *= (F * G * VdotH * mat.ao) / max(NdotV * NdotH * specProb, 1e-5);
      prevSpecularBounce = (uWorldEnvMode == 0 || uWorldEnvCdfValid == 0) && rClamped < 0.08;
      float diffPdf = NdotL * INV_PI;
      float specPdf = (distributionGGX(NdotH, alpha) * NdotH) / max(4.0 * VdotH, 1e-5);
      prevBsdfPdf = mix(diffPdf, specPdf, specProb);
    } else {
      nextDir = sampleCosineHemisphere(rand2(rng), N);
      vec3 F = fresnelSchlick(max(dot(N, V), 0.0), F0);
      vec3 kD = (1.0 - F) * (1.0 - mat.metalness) * (1.0 - mat.transmission);
      throughput *= (kD * mat.albedo * mat.ao) / max(1.0 - specProb, 1e-5);
      prevSpecularBounce = false;
      float NdotL = max(dot(N, nextDir), 0.0);
      vec3 H = normalize(V + nextDir);
      float NdotH = max(dot(N, H), 1e-4);
      float VdotH = max(dot(V, H), 1e-4);
      float diffPdf = NdotL * INV_PI;
      float specPdf = (distributionGGX(NdotH, alpha) * NdotH) / max(4.0 * VdotH, 1e-5);
      prevBsdfPdf = mix(diffPdf, specPdf, specProb);
    }

    throughput = min(throughput, vec3(32.0));

    if (bounce >= 1) {
      float survive = clamp(max(throughput.r, max(throughput.g, throughput.b)), 0.12, 0.95);
      if (rand01(rng) > survive) break;
      throughput /= survive;
    }

    ro = hit.pos + hit.geomNormal * EPS * 2.0;
    rd = normalize(nextDir);
  }

  if (uDebugMode == 0 && primaryHitDist > 0.0 && uFogEnabled > 0.5 && uFogDensity > 0.0001) {
    float fogMix = computeRayFogFactor(primaryRo, primaryRd, primaryHitDist);
    radiance = mix(radiance, uFogColor, fogMix);
  }

  radiance = mix(radiance, vec3(0.0), bvec3(isnan(radiance.r) || isinf(radiance.r), isnan(radiance.g) || isinf(radiance.g), isnan(radiance.b) || isinf(radiance.b)));
  vec3 sanitized = clamp(radiance, vec3(0.0), vec3(64.0));
  if (uOutputSumMode == 1) {
    vec3 prevSum = uAccumReset == 1 ? vec3(0.0) : texelFetch(uPrevAccumTex, localPx, 0).rgb;
    fragColor = vec4(prevSum + sanitized, 1.0);
  } else {
    vec3 prev = uSampleIndex > 0 && uAccumReset == 0 ? texelFetch(uPrevAccumTex, localPx, 0).rgb : vec3(0.0);
    float blend = 1.0 / float(uSampleIndex + 1);
    fragColor = vec4(mix(prev, sanitized, blend), 1.0);
  }
}
`;

export const PT_BLOOM_PREFILTER_FRAGMENT_SHADER = `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uAccumTex;
uniform vec2 uTexelSize;
uniform float uExposure;
uniform float uBloomThreshold;

vec3 karisExtract(vec3 hdr) {
  float lum = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  float maxCh = max(hdr.r, max(hdr.g, hdr.b));
  float energy = max(lum, maxCh * 0.72);
  float knee = max(uBloomThreshold * 0.35, 0.08);
  float ramp = smoothstep(max(uBloomThreshold - knee, 0.0), uBloomThreshold + knee * 0.35, energy);
  return min(max(hdr * ramp, vec3(0.0)), vec3(24.0));
}

float karisWeight(vec3 c) {
  float l = max(c.r, max(c.g, c.b));
  return 1.0 / (1.0 + l * 0.25);
}

void main() {
  vec2 d = uTexelSize * 0.5;
  vec3 c0 = karisExtract(texture(uAccumTex, clamp(vUv + vec2(-d.x, -d.y), vec2(0.0), vec2(1.0))).rgb * uExposure);
  vec3 c1 = karisExtract(texture(uAccumTex, clamp(vUv + vec2( d.x, -d.y), vec2(0.0), vec2(1.0))).rgb * uExposure);
  vec3 c2 = karisExtract(texture(uAccumTex, clamp(vUv + vec2(-d.x,  d.y), vec2(0.0), vec2(1.0))).rgb * uExposure);
  vec3 c3 = karisExtract(texture(uAccumTex, clamp(vUv + vec2( d.x,  d.y), vec2(0.0), vec2(1.0))).rgb * uExposure);

  float w0 = karisWeight(c0);
  float w1 = karisWeight(c1);
  float w2 = karisWeight(c2);
  float w3 = karisWeight(c3);
  vec3 avg = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(w0 + w1 + w2 + w3, 1e-5);
  fragColor = vec4(avg, 1.0);
}
`;

export const PT_BLOOM_DOWNSAMPLE_FRAGMENT_SHADER = `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform vec2 uTexelSize;

void main() {
  float x = uTexelSize.x;
  float y = uTexelSize.y;

  vec3 a = texture(uSourceTex, clamp(vUv + vec2(-2.0 * x,  2.0 * y), vec2(0.0), vec2(1.0))).rgb;
  vec3 b = texture(uSourceTex, clamp(vUv + vec2( 0.0,      2.0 * y), vec2(0.0), vec2(1.0))).rgb;
  vec3 c = texture(uSourceTex, clamp(vUv + vec2( 2.0 * x,  2.0 * y), vec2(0.0), vec2(1.0))).rgb;
  vec3 d = texture(uSourceTex, clamp(vUv + vec2(-2.0 * x,  0.0),     vec2(0.0), vec2(1.0))).rgb;
  vec3 e = texture(uSourceTex, clamp(vUv,                             vec2(0.0), vec2(1.0))).rgb;
  vec3 f = texture(uSourceTex, clamp(vUv + vec2( 2.0 * x,  0.0),     vec2(0.0), vec2(1.0))).rgb;
  vec3 g = texture(uSourceTex, clamp(vUv + vec2(-2.0 * x, -2.0 * y), vec2(0.0), vec2(1.0))).rgb;
  vec3 h = texture(uSourceTex, clamp(vUv + vec2( 0.0,     -2.0 * y), vec2(0.0), vec2(1.0))).rgb;
  vec3 i = texture(uSourceTex, clamp(vUv + vec2( 2.0 * x, -2.0 * y), vec2(0.0), vec2(1.0))).rgb;

  vec3 j = texture(uSourceTex, clamp(vUv + vec2(-x,  y), vec2(0.0), vec2(1.0))).rgb;
  vec3 k = texture(uSourceTex, clamp(vUv + vec2( x,  y), vec2(0.0), vec2(1.0))).rgb;
  vec3 l = texture(uSourceTex, clamp(vUv + vec2(-x, -y), vec2(0.0), vec2(1.0))).rgb;
  vec3 m = texture(uSourceTex, clamp(vUv + vec2( x, -y), vec2(0.0), vec2(1.0))).rgb;

  vec3 res = e * 0.125;
  res += (a + c + g + i) * 0.03125;
  res += (b + d + f + h) * 0.0625;
  res += (j + k + l + m) * 0.125;
  fragColor = vec4(max(res, vec3(0.0)), 1.0);
}
`;

export const PT_BLOOM_UPSAMPLE_FRAGMENT_SHADER = `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform sampler2D uHigherMipTex;
uniform vec2 uTexelSize;
uniform float uBloomRadius;
uniform float uMipWeight;

void main() {
  float spread = 1.1 + uBloomRadius * 2.1;
  float x = uTexelSize.x * spread;
  float y = uTexelSize.y * spread;

  vec3 a = texture(uSourceTex, clamp(vUv + vec2(-x,  y), vec2(0.0), vec2(1.0))).rgb;
  vec3 b = texture(uSourceTex, clamp(vUv + vec2( 0.0, y), vec2(0.0), vec2(1.0))).rgb;
  vec3 c = texture(uSourceTex, clamp(vUv + vec2( x,  y), vec2(0.0), vec2(1.0))).rgb;
  vec3 d = texture(uSourceTex, clamp(vUv + vec2(-x,  0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 e = texture(uSourceTex, clamp(vUv, vec2(0.0), vec2(1.0))).rgb;
  vec3 f = texture(uSourceTex, clamp(vUv + vec2( x,  0.0), vec2(0.0), vec2(1.0))).rgb;
  vec3 g = texture(uSourceTex, clamp(vUv + vec2(-x, -y), vec2(0.0), vec2(1.0))).rgb;
  vec3 h = texture(uSourceTex, clamp(vUv + vec2( 0.0, -y), vec2(0.0), vec2(1.0))).rgb;
  vec3 i = texture(uSourceTex, clamp(vUv + vec2( x, -y), vec2(0.0), vec2(1.0))).rgb;

  vec3 upsampled = e * 4.0 + (b + d + f + h) * 2.0 + (a + c + g + i);
  upsampled *= (1.0 / 16.0);

  vec3 higher = texture(uHigherMipTex, vUv).rgb;
  fragColor = vec4(higher + upsampled * uMipWeight, 1.0);
}
`;

export const PT_BLOOM_BLUR_FRAGMENT_SHADER = `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSourceTex;
uniform vec2 uTexelOffset;

void main() {
  vec3 c = texture(uSourceTex, vUv).rgb * 0.227027;
  c += texture(uSourceTex, clamp(vUv + uTexelOffset * 1.384615, vec2(0.0), vec2(1.0))).rgb * 0.316216;
  c += texture(uSourceTex, clamp(vUv - uTexelOffset * 1.384615, vec2(0.0), vec2(1.0))).rgb * 0.316216;
  c += texture(uSourceTex, clamp(vUv + uTexelOffset * 3.230769, vec2(0.0), vec2(1.0))).rgb * 0.070270;
  c += texture(uSourceTex, clamp(vUv - uTexelOffset * 3.230769, vec2(0.0), vec2(1.0))).rgb * 0.070270;
  fragColor = vec4(c, 1.0);
}
`;

export const DENOISE_DISPLAY_FRAGMENT_SHADER = `
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uAccumTex;
uniform sampler2D uBloomTex;
uniform vec2 uTexelSize;
uniform int uSampleCount;
uniform float uDenoiseStrength;
uniform float uExposure;
uniform float uContrast;
uniform float uGamma;
uniform int uToneMappingMode; // 0 = linear, 1 = reinhard, 2 = aces
uniform int uBypassToneMap;
uniform float uBloomEnabled;
uniform float uBloomIntensity;

vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmicThreeJS(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  vec3 c = max(color, vec3(0.0)) / 0.6;
  c = ACESInputMat * c;
  c = rrtAndOdtFit(c);
  c = ACESOutputMat * c;
  return clamp(c, 0.0, 1.0);
}

vec3 sRGBTransferOETF(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  return mix(x * 12.92, 1.055 * pow(max(x, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), x));
}

void main() {
  vec3 center = texture(uAccumTex, vUv).rgb;

  if (uBypassToneMap == 1) {
    fragColor = vec4(sRGBTransferOETF(center), 1.0);
    return;
  }

  float centerLum = dot(center, vec3(0.2126, 0.7152, 0.0722));
  float adaptiveWeight = uDenoiseStrength * clamp(1.0 - float(uSampleCount) / 96.0, 0.0, 1.0);
  vec3 filtered = center;

  if (adaptiveWeight > 0.01) {
    vec3 sum = vec3(0.0);
    float totalW = 0.0;
    float sigmaColor = mix(0.14, 0.35, adaptiveWeight);

    for (int dy = -2; dy <= 2; dy++) {
      for (int dx = -2; dx <= 2; dx++) {
        vec2 offset = vec2(float(dx), float(dy)) * uTexelSize;
        vec3 sampleRgb = texture(uAccumTex, clamp(vUv + offset, vec2(0.0), vec2(1.0))).rgb;
        float sampleLum = dot(sampleRgb, vec3(0.2126, 0.7152, 0.0722));

        float spatialDist2 = float(dx * dx + dy * dy);
        float wSpatial = exp(-spatialDist2 / 4.5);
        float lumDiff = abs(sampleLum - centerLum) / max(centerLum + 0.15, 0.15);
        float wRange = exp(-(lumDiff * lumDiff) / (2.0 * sigmaColor * sigmaColor));
        float w = wSpatial * wRange;

        sum += sampleRgb * w;
        totalW += w;
      }
    }
    vec3 denoised = sum / max(totalW, 1e-5);
    filtered = mix(center, denoised, adaptiveWeight);
  }

  vec3 hdr = filtered * uExposure;
  if (uBloomEnabled > 0.5 && uBloomIntensity > 0.001) {
    vec3 bloom = texture(uBloomTex, vUv).rgb;
    hdr += bloom * uBloomIntensity;
  }

  vec3 mapped;
  if (uToneMappingMode == 0) {
    mapped = clamp(hdr, 0.0, 1.0);
  } else if (uToneMappingMode == 1) {
    mapped = clamp(hdr / (1.0 + hdr), 0.0, 1.0);
  } else {
    mapped = acesFilmicThreeJS(hdr);
  }

  vec3 srgb = sRGBTransferOETF(mapped);
  srgb = max((srgb - 0.5) * uContrast + 0.5, vec3(0.0));
  if (abs(uGamma - 2.2) > 0.01) {
    srgb = pow(max(srgb, vec3(1e-5)), vec3(2.2 / max(uGamma, 0.1)));
  }

  fragColor = vec4(srgb, 1.0);
}
`;
