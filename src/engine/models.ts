import * as THREE from 'three';
import { ClubSpec } from '../types/golf';

/**
 * Composite 7-part procedural Golf Club model pivoted at grip top (for swing arc rotation)
 */
export function createGolfClubGroup(headStyle: ClubSpec['headStyle']): THREE.Group {
  const club = new THREE.Group();

  // Materials with varied roughness & metalness
  const gripMat = new THREE.MeshStandardMaterial({
    color: 0x16191d,
    roughness: 0.88,
    metalness: 0.05,
  });
  const gripCapMat = new THREE.MeshStandardMaterial({
    color: 0xd4a84f,
    roughness: 0.35,
    metalness: 0.8,
  });
  const shaftMat = new THREE.MeshPhysicalMaterial({
    color: headStyle === 'driver' || headStyle === 'wood' ? 0x262d38 : 0xcbd5e1,
    roughness: headStyle === 'driver' || headStyle === 'wood' ? 0.25 : 0.16,
    metalness: headStyle === 'driver' || headStyle === 'wood' ? 0.45 : 0.94,
    clearcoat: 0.7,
  });
  const ferruleMat = new THREE.MeshStandardMaterial({
    color: 0x111418,
    roughness: 0.4,
    metalness: 0.1,
  });
  const headBodyMat = new THREE.MeshPhysicalMaterial({
    color: headStyle === 'driver' || headStyle === 'wood' ? 0x181e27 : 0xd7dfe8,
    roughness: headStyle === 'driver' || headStyle === 'wood' ? 0.18 : 0.24,
    metalness: headStyle === 'driver' || headStyle === 'wood' ? 0.78 : 0.92,
    clearcoat: headStyle === 'driver' || headStyle === 'wood' ? 0.95 : 0.2,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6b4,
    roughness: 0.36,
    metalness: 0.88,
  });

  const shaftLength = headStyle === 'driver' ? 1.12 : headStyle === 'putter' ? 0.88 : 0.96;

  // 1. Grip butt cap
  const butt = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.015, 0.02, 16), gripCapMat);
  butt.position.y = -0.01;
  club.add(butt);

  // 2. Tapered rubber grip
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.0115, 0.26, 16), gripMat);
  grip.position.y = -0.15;
  club.add(grip);

  // 3. Tapered shaft
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0068, 0.0048, shaftLength - 0.26, 14),
    shaftMat,
  );
  shaft.position.y = -(0.26 + (shaftLength - 0.26) / 2);
  shaft.castShadow = true;
  club.add(shaft);

  // 4. Hosel ferrule
  const ferrule = new THREE.Mesh(new THREE.CylinderGeometry(0.0062, 0.0072, 0.032, 14), ferruleMat);
  ferrule.position.y = -shaftLength;
  club.add(ferrule);

  // 5-7. Clubhead assembly at bottom of shaft
  const headPivot = new THREE.Group();
  headPivot.position.y = -shaftLength - 0.015;
  club.add(headPivot);

  if (headStyle === 'driver' || headStyle === 'wood') {
    const sc = headStyle === 'driver' ? 1.0 : 0.82;
    // Crown shell
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.068 * sc, 24, 18),
      headBodyMat,
    );
    crown.scale.set(1.15, 0.56, 1.35);
    crown.position.set(0.052 * sc, -0.018, 0.012);
    crown.castShadow = true;
    headPivot.add(crown);

    // Titanium strike face plate
    const face = new THREE.Mesh(
      new THREE.BoxGeometry(0.095 * sc, 0.048 * sc, 0.008),
      faceMat,
    );
    face.position.set(0.056 * sc, -0.018, -0.045 * sc);
    face.rotation.y = 0.08;
    headPivot.add(face);

    // Tungsten sole weight badge
    const weight = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016 * sc, 0.016 * sc, 0.008, 12),
      gripCapMat,
    );
    weight.position.set(0.056 * sc, -0.048 * sc, 0.042 * sc);
    headPivot.add(weight);
  } else if (headStyle === 'putter') {
    // Milled blade putter head
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.026, 0.036), headBodyMat);
    blade.position.set(0.048, -0.015, 0);
    blade.castShadow = true;
    headPivot.add(blade);

    const insert = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.02, 0.004), gripCapMat);
    insert.position.set(0.048, -0.015, -0.019);
    headPivot.add(insert);

    const sightLine = new THREE.Mesh(
      new THREE.BoxGeometry(0.004, 0.004, 0.028),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    sightLine.position.set(0.048, -0.001, 0.002);
    headPivot.add(sightLine);
  } else {
    // Forged cavity-back iron / wedge
    const loftScale = headStyle === 'wedge' ? 0.52 : 0.34;
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, 0);
    bladeShape.lineTo(0.082, 0);
    bladeShape.lineTo(0.086, 0.044);
    bladeShape.lineTo(0.012, 0.032);
    bladeShape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.003,
      bevelSize: 0.003,
      bevelSegments: 2,
    });
    const blade = new THREE.Mesh(bladeGeo, headBodyMat);
    blade.position.set(0.008, -0.032, -0.007);
    blade.rotation.x = -loftScale;
    blade.castShadow = true;
    headPivot.add(blade);

    const hosel = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.042, 12), headBodyMat);
    hosel.position.set(0.004, -0.012, 0);
    headPivot.add(hosel);

    const facePad = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.028, 0.004), faceMat);
    facePad.position.set(0.048, -0.014, -0.009);
    facePad.rotation.x = -loftScale;
    headPivot.add(facePad);
  }

  return club;
}

/**
 * Composite 5-part Flagstick, Cup Liner & Wind-Reactive Pennant
 */
export function createFlagstickGroup(): {
  group: THREE.Group;
  flagMesh: THREE.Mesh;
} {
  const group = new THREE.Group();

  // 1. Sunken hole cup dark interior
  const cupVoid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.068, 0.12, 24),
    new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.95 }),
  );
  cupVoid.position.y = -0.04;
  group.add(cupVoid);

  // 2. White USGA cup liner rim
  const cupRim = new THREE.Mesh(
    new THREE.RingGeometry(0.058, 0.073, 24),
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45, side: THREE.DoubleSide }),
  );
  cupRim.rotation.x = -Math.PI / 2;
  cupRim.position.y = 0.012;
  group.add(cupRim);

  // 3. Tapered fiberglass flagstick
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.016, 2.35, 12),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.2 }),
  );
  pole.position.y = 1.175;
  pole.castShadow = true;
  group.add(pole);

  // 4. Brass top finial
  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.026, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.25, metalness: 0.85 }),
  );
  finial.position.y = 2.36;
  group.add(finial);

  // 5. Subdivided flag pennant (animated vertices in render loop for wind)
  const flagGeo = new THREE.PlaneGeometry(0.62, 0.4, 10, 4);
  flagGeo.translate(0.31, 0, 0); // pivot at pole edge
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    roughness: 0.72,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const flagMesh = new THREE.Mesh(flagGeo, flagMat);
  flagMesh.position.y = 2.12;
  flagMesh.castShadow = true;
  group.add(flagMesh);

  return { group, flagMesh };
}

/**
 * Composite 6-part Pine Tree (grounded at y = 0)
 */
export function createPineTreeGroup(scale = 1): THREE.Group {
  const tree = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x4b3626,
    roughness: 0.94,
    metalness: 0.02,
  });
  const needleDark = new THREE.MeshStandardMaterial({
    color: 0x1e4028,
    roughness: 0.86,
    metalness: 0.02,
  });
  const needleMid = new THREE.MeshStandardMaterial({
    color: 0x265231,
    roughness: 0.82,
    metalness: 0.02,
  });

  // Root flare
  const flare = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 0.7, 8), barkMat);
  flare.position.y = 0.35;
  flare.castShadow = true;
  tree.add(flare);

  // Main trunk
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.3, 6.2, 8), barkMat);
  trunk.position.y = 3.1;
  trunk.castShadow = true;
  tree.add(trunk);

  // 4 layered bough cones
  const tiers = [
    { y: 4.2, r: 2.7, h: 3.4, mat: needleDark },
    { y: 6.1, r: 2.25, h: 3.2, mat: needleMid },
    { y: 7.9, r: 1.7, h: 2.8, mat: needleDark },
    { y: 9.5, r: 1.1, h: 2.4, mat: needleMid },
  ];
  tiers.forEach((t, idx) => {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 9), t.mat);
    cone.position.y = t.y;
    cone.rotation.y = idx * 0.55;
    cone.castShadow = true;
    cone.receiveShadow = true;
    tree.add(cone);
  });

  tree.scale.setScalar(scale);
  return tree;
}

/**
 * Composite 7-part Broadleaf Oak Tree (grounded at y = 0)
 */
export function createOakTreeGroup(scale = 1): THREE.Group {
  const tree = new THREE.Group();
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x523c2d,
    roughness: 0.92,
  });
  const leafMat1 = new THREE.MeshStandardMaterial({
    color: 0x2f5f2b,
    roughness: 0.8,
  });
  const leafMat2 = new THREE.MeshStandardMaterial({
    color: 0x3b7333,
    roughness: 0.78,
  });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.56, 3.8, 9), barkMat);
  trunk.position.y = 1.9;
  trunk.castShadow = true;
  tree.add(trunk);

  const branch1 = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 2.4, 7), barkMat);
  branch1.position.set(0.65, 3.8, 0.2);
  branch1.rotation.z = -0.52;
  branch1.castShadow = true;
  tree.add(branch1);

  const branch2 = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.24, 2.2, 7), barkMat);
  branch2.position.set(-0.62, 3.7, -0.25);
  branch2.rotation.z = 0.48;
  branch2.castShadow = true;
  tree.add(branch2);

  const crowns = [
    { x: 0, y: 5.9, z: 0, r: 2.45, mat: leafMat1 },
    { x: 1.5, y: 5.1, z: 0.65, r: 1.85, mat: leafMat2 },
    { x: -1.45, y: 5.0, z: -0.5, r: 1.8, mat: leafMat2 },
    { x: 0.4, y: 5.2, z: -1.35, r: 1.7, mat: leafMat1 },
    { x: -0.35, y: 6.8, z: 0.45, r: 1.65, mat: leafMat2 },
  ];
  crowns.forEach((c) => {
    const blob = new THREE.Mesh(new THREE.DodecahedronGeometry(c.r, 1), c.mat);
    blob.position.set(c.x, c.y, c.z);
    blob.scale.y = 0.82;
    blob.castShadow = true;
    blob.receiveShadow = true;
    tree.add(blob);
  });

  tree.scale.setScalar(scale);
  return tree;
}

/**
 * Composite 4-part Granite Boulder Outcrop (grounded at y = 0)
 */
export function createBoulderGroup(scale = 1): THREE.Group {
  const grp = new THREE.Group();
  const stoneMat1 = new THREE.MeshStandardMaterial({
    color: 0x6b7075,
    roughness: 0.88,
    metalness: 0.08,
    flatShading: true,
  });
  const stoneMat2 = new THREE.MeshStandardMaterial({
    color: 0x565c59,
    roughness: 0.92,
    metalness: 0.05,
    flatShading: true,
  });

  const main = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 1), stoneMat1);
  main.scale.set(1.2, 0.72, 1.0);
  main.position.y = 0.62;
  main.castShadow = true;
  main.receiveShadow = true;
  grp.add(main);

  const side = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 1), stoneMat2);
  side.scale.set(1.1, 0.68, 0.95);
  side.position.set(0.95, 0.4, 0.45);
  side.castShadow = true;
  grp.add(side);

  const cap = new THREE.Mesh(new THREE.DodecahedronGeometry(0.65, 1), stoneMat1);
  cap.scale.set(0.9, 0.6, 1.15);
  cap.position.set(-0.75, 0.32, -0.4);
  cap.castShadow = true;
  grp.add(cap);

  grp.scale.setScalar(scale);
  return grp;
}

/**
 * Composite 6-part Timber Footbridge
 */
export function createBridgeGroup(scale = 1): THREE.Group {
  const bridge = new THREE.Group();
  const timberMat = new THREE.MeshStandardMaterial({
    color: 0x6f4e37,
    roughness: 0.85,
  });
  const beamMat = new THREE.MeshStandardMaterial({
    color: 0x4b3322,
    roughness: 0.9,
  });

  // Main deck
  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, 8.2), timberMat);
  deck.position.y = 0.42;
  deck.castShadow = true;
  deck.receiveShadow = true;
  bridge.add(deck);

  // Side beams
  [-1.5, 1.5].forEach((sx) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.35, 8.4), beamMat);
    beam.position.set(sx, 0.3, 0);
    beam.castShadow = true;
    bridge.add(beam);

    // Posts + handrail
    [-3.5, 0, 3.5].forEach((pz) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.05, 0.14), beamMat);
      post.position.set(sx, 0.95, pz);
      post.castShadow = true;
      bridge.add(post);
    });
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 7.3), timberMat);
    rail.position.set(sx, 1.44, 0);
    rail.castShadow = true;
    bridge.add(rail);
  });

  bridge.scale.setScalar(scale);
  return bridge;
}

/**
 * Twin Championship Tee Markers
 */
export function createTeeMarkersGroup(): THREE.Group {
  const grp = new THREE.Group();
  const markerMat = new THREE.MeshPhysicalMaterial({
    color: 0xc9963b,
    roughness: 0.22,
    metalness: 0.88,
    clearcoat: 0.5,
  });
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.6,
  });

  [-2.2, 2.2].forEach((ox) => {
    const marker = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.06, 16), baseMat);
    base.position.y = 0.03;
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 16), markerMat);
    sphere.position.y = 0.14;
    sphere.castShadow = true;
    marker.add(base, sphere);
    marker.position.x = ox;
    grp.add(marker);
  });
  return grp;
}
