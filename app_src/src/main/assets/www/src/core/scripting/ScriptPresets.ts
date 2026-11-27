import type { ScriptPreset } from './ScriptTypes';

export const BUILTIN_SCRIPT_PRESETS: ScriptPreset[] = [
  {
    id: 'multi_story_building',
    labelEn: 'Multi-Story Building',
    labelAr: 'مبنى متعدد الطوابق',
    code: `// Multi-Story Architectural Tower Generator
const group = DimensiX.createGroup({
  name: 'Procedural Tower',
  position: { x: -3.0, y: 0, z: -2.8 },
});
const facadeTex = DimensiX.createProceduralTexture({
  name: 'Architectural Grid',
  pattern: 'grid',
  size: 128,
  colorA: '#1E293B',
  colorB: '#38BDF8',
});

// Compact architectural plinth
DimensiX.createCube({
  name: 'Tower Plaza Plinth',
  parent: group,
  position: { x: 0, y: 0.06, z: 0 },
  scale: { x: 3.1, y: 0.12, z: 3.1 },
  color: '#0F172A',
  roughness: 0.22,
  metalness: 0.4,
});

const floors = 5;
for (let f = 0; f < floors; f++) {
  const y = 0.52 + f * 0.84;
  const w = 2.2 - f * 0.14;
  // Floor core slab
  const slab = DimensiX.createCube({
    name: 'Floor_' + (f + 1),
    parent: group,
    position: { x: 0, y, z: 0 },
    scale: { x: w, y: 0.72, z: w },
    color: f % 2 === 0 ? '#334155' : '#1E293B',
    roughness: 0.28,
    metalness: 0.6,
  });
  slab.setTexture('baseColor', facadeTex);
  slab.setMaterial({ uvScale: { x: 2, y: 1 } });

  // Glowing floor rim accent
  DimensiX.createCube({
    name: 'Glow_Band_' + (f + 1),
    parent: group,
    position: { x: 0, y: y + 0.38, z: 0 },
    scale: { x: w + 0.06, y: 0.07, z: w + 0.06 },
    color: '#38BDF8',
    emissive: '#38BDF8',
    emissiveIntensity: 2.2,
    roughness: 0.2,
  });
}

// Crown beacon
DimensiX.createSphere({
  name: 'Tower Crown Beacon',
  parent: group,
  position: { x: 0, y: 0.52 + floors * 0.84 + 0.35, z: 0 },
  scale: { x: 0.52, y: 0.52, z: 0.52 },
  color: '#A855F7',
  emissive: '#C084FC',
  emissiveIntensity: 3.4,
  roughness: 0.15,
});

DimensiX.log('Generated ' + floors + '-story tower with emissive bands.');`,
  },
  {
    id: 'neon_pillars_plaza',
    labelEn: 'Emissive Pillars Ring',
    labelAr: 'ساحة الأعمدة المضيئة',
    code: `// Circular Neon Pillar Ring + Checker Floor
const ring = DimensiX.createGroup({ name: 'Neon Pillar Plaza' });
const checker = DimensiX.createProceduralTexture({
  name: 'Marble Checker',
  pattern: 'checker',
  size: 128,
  colorA: '#0F172A',
  colorB: '#334155',
});

const floor = DimensiX.createPlane({
  name: 'Reflective Checker Plaza',
  parent: ring,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: -90, y: 0, z: 0 },
  scale: { x: 9, y: 9, z: 1 },
  roughness: 0.14,
  metalness: 0.3,
});
floor.setTexture('baseColor', checker);
floor.setMaterial({ uvScale: { x: 4, y: 4 } });

const count = 8;
const radius = 2.6;
for (let i = 0; i < count; i++) {
  const angle = (i / count) * Math.PI * 2;
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const glowColor = i % 2 === 0 ? '#22D3EE' : '#A855F7';

  DimensiX.createCylinder({
    name: 'Pillar_' + (i + 1),
    parent: ring,
    position: { x, y: 0.9, z },
    scale: { x: 0.34, y: 1.8, z: 0.34 },
    color: '#1E293B',
    metalness: 0.85,
    roughness: 0.22,
  });

  DimensiX.createTorus({
    name: 'Halo_' + (i + 1),
    parent: ring,
    position: { x, y: 1.95, z },
    rotation: { x: 90, y: 0, z: 0 },
    scale: { x: 0.48, y: 0.48, z: 0.48 },
    color: glowColor,
    emissive: glowColor,
    emissiveIntensity: 3.0,
    roughness: 0.15,
  });
}

DimensiX.log('Created 8 pillars with alternating cyan/violet glow rings.');`,
  },
  {
    id: 'procedural_trees',
    labelEn: 'Stylized Pine Grove',
    labelAr: 'بستان الأشجار الإجرائي',
    code: `// Procedural Stylized Pine Trees + Warm Walkway
const grove = DimensiX.createGroup({ name: 'Pine Grove' });

for (let i = 0; i < 6; i++) {
  const angle = (i / 6) * Math.PI * 2;
  const dist = 2.2 + (i % 2) * 0.9;
  const x = Math.cos(angle) * dist;
  const z = Math.sin(angle) * dist;
  const hScale = 0.85 + (i % 3) * 0.22;

  DimensiX.createCylinder({
    name: 'Trunk_' + (i + 1),
    parent: grove,
    position: { x, y: 0.45 * hScale, z },
    scale: { x: 0.2, y: 0.9 * hScale, z: 0.2 },
    color: '#78350F',
    roughness: 0.85,
  });

  for (let tier = 0; tier < 3; tier++) {
    const s = (1.05 - tier * 0.24) * hScale;
    DimensiX.createCone({
      name: 'Foliage_' + (i + 1) + '_' + tier,
      parent: grove,
      position: { x, y: (0.95 + tier * 0.52) * hScale, z },
      scale: { x: s, y: 0.85 * hScale, z: s },
      color: tier === 2 ? '#10B981' : '#059669',
      roughness: 0.65,
    });
  }
}

DimensiX.createLight({
  name: 'Grove Warm Lamp',
  lightType: 'pointLight',
  parent: grove,
  position: { x: 0, y: 2.8, z: 0 },
  color: '#FDE68A',
  intensity: 14,
  distance: 16,
});

DimensiX.log('Generated 6 multi-tier stylized pine trees.');`,
  },
];
