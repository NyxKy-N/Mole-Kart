import * as THREE from 'three';
import { RaceGraph } from '../game/RaceGraph';
import type { TrackMeta, TrackTriggerBox } from '../types';
import type { AnimatedUvMat } from './AssetLoader';

interface RawRamp {
  platform: THREE.Object3D;
  slop: THREE.Mesh;
  rim?: THREE.Mesh;
}

function createSolidRampTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Solid metallic slate deck with cross-rib traction bars
  ctx.fillStyle = '#2a364a';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#33425a';
  for (let y = 0; y < 256; y += 32) {
    ctx.fillRect(0, y, 256, 12);
  }

  // Left and right solid steel side rails
  ctx.fillStyle = '#53647e';
  ctx.fillRect(0, 0, 18, 256);
  ctx.fillRect(238, 0, 18, 256);
  ctx.fillStyle = '#1b2433';
  ctx.fillRect(18, 0, 4, 256);
  ctx.fillRect(234, 0, 4, 256);

  // Upward-pointing amber-gold boost chevrons (canvas -Y maps to +V uphill)
  const drawChevron = (cy: number, fill: string, rim: string) => {
    ctx.beginPath();
    ctx.moveTo(128, cy - 52);
    ctx.lineTo(44, cy + 12);
    ctx.lineTo(44, cy + 48);
    ctx.lineTo(128, cy - 16);
    ctx.lineTo(212, cy + 48);
    ctx.lineTo(212, cy + 12);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = rim;
    ctx.stroke();
  };

  drawChevron(68, '#ffd25a', '#162030');
  drawChevron(196, '#f0aa30', '#162030');

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2.2);
  tex.needsUpdate = true;
  return tex;
}

function isRampOnlyCollisionName(name: string): boolean {
  const nl = name.toLowerCase();
  return (
    nl === 'road__object01' ||
    nl === 'road__speed' ||
    nl === 'road__col' ||
    nl.startsWith('road__solid_ramp')
  );
}

function findPlatformAndRim(slop: THREE.Mesh): RawRamp {
  let wrapper: THREE.Object3D = slop;
  if (
    slop.parent &&
    (slop.parent.userData?.name || slop.parent.name || '').toLowerCase().includes('slop_sta')
  ) {
    wrapper = slop.parent;
  }
  const platform = wrapper.parent ?? wrapper;
  let rim: THREE.Mesh | undefined;
  for (const ch of platform.children) {
    if (ch === wrapper || ch === slop) continue;
    const nm = (ch.userData?.name || ch.name || '').toLowerCase();
    if (nm.includes('object01')) {
      if ((ch as THREE.Mesh).isMesh) {
        rim = ch as THREE.Mesh;
        break;
      }
      ch.traverse((sub) => {
        if (!rim && (sub as THREE.Mesh).isMesh) rim = sub as THREE.Mesh;
      });
    }
  }
  return { platform, slop, rim };
}

function rotateObjectAroundWorldY(obj: THREE.Object3D, worldPivot: THREE.Vector3, deltaWorldYaw: number): void {
  if (Math.abs(deltaWorldYaw) < 1e-4 || !obj.parent) return;
  obj.parent.updateMatrixWorld(true);
  obj.updateMatrixWorld(true);

  const worldUp = new THREE.Vector3(0, 1, 0);
  const qWorldDelta = new THREE.Quaternion().setFromAxisAngle(worldUp, deltaWorldYaw);

  const parentWorldQuat = new THREE.Quaternion();
  obj.parent.getWorldQuaternion(parentWorldQuat);
  const parentWorldScale = new THREE.Vector3();
  obj.parent.getWorldScale(parentWorldScale);

  // Convert world delta rotation cleanly into parent local rotation (handling mirrored X tracks)
  const localAxis = worldUp.clone().applyQuaternion(parentWorldQuat.clone().invert()).normalize();
  const mirrorSign = parentWorldScale.x * parentWorldScale.y * parentWorldScale.z < 0 ? -1 : 1;
  const qParentDelta = new THREE.Quaternion().setFromAxisAngle(localAxis, deltaWorldYaw * mirrorSign);

  // Rotate position offset around worldPivot
  const worldPos = new THREE.Vector3();
  obj.getWorldPosition(worldPos);
  worldPos.sub(worldPivot).applyQuaternion(qWorldDelta).add(worldPivot);
  obj.parent.worldToLocal(worldPos);
  obj.position.copy(worldPos);

  // Pre-multiply orientation delta in parent space so local non-uniform scale never shears
  obj.quaternion.premultiply(qParentDelta);
  obj.updateMatrixWorld(true);
}

export function installSolidAlignedRamps(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  animatedMats: AnimatedUvMat[],
): void {
  const slops: THREE.Mesh[] = [];
  visual.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const nm = (mesh.userData.name || mesh.name || '').toLowerCase();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const hasSlopMat = mats.some((m) => (m?.name || '').toLowerCase().includes('slop'));
    if (nm.includes('slop_sta') || hasSlopMat) {
      slops.push(mesh);
    }
  });
  if (slops.length === 0) return;

  visual.updateMatrixWorld(true);
  collision.updateMatrixWorld(true);

  // Strictly gather real ground collision meshes (exclude ramp-only Object01/speed/col meshes!)
  const terrainMeshes: THREE.Object3D[] = [];
  const oldRampColMeshes: Array<{ mesh: THREE.Mesh; center: THREE.Vector3 }> = [];
  const tmpBox = new THREE.Box3();
  collision.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const nl = (mesh.name || '').toLowerCase();
    if (isRampOnlyCollisionName(nl)) {
      tmpBox.setFromObject(mesh);
      if (!tmpBox.isEmpty()) {
        oldRampColMeshes.push({ mesh, center: tmpBox.getCenter(new THREE.Vector3()) });
      }
      return;
    }
    if (nl.startsWith('road__') || nl.startsWith('offroad__')) {
      terrainMeshes.push(mesh);
    }
  });

  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const probeOrigin = new THREE.Vector3();
  const sampleTerrainY = (x: number, yHint: number, z: number): number | undefined => {
    if (terrainMeshes.length === 0) return undefined;
    ray.far = 28;
    probeOrigin.set(x, yHint + 12, z);
    ray.set(probeOrigin, down);
    const hits = ray.intersectObjects(terrainMeshes, false);
    if (hits.length === 0) return undefined;
    // Prefer closest surface near yHint
    let best = hits[0].point.y;
    let bestDist = Math.abs(best - yHint);
    for (let i = 1; i < hits.length; i++) {
      const d = Math.abs(hits[i].point.y - yHint);
      if (d < bestDist) {
        bestDist = d;
        best = hits[i].point.y;
      }
    }
    return best;
  };

  const graph = new RaceGraph(meta);
  const deckTex = createSolidRampTexture();
  animatedMats.push({ map: deckTex, speedX: 0, speedY: -1.45 });

  const deckMat = new THREE.MeshStandardMaterial({
    map: deckTex,
    roughness: 0.44,
    metalness: 0.18,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const backMat = new THREE.MeshStandardMaterial({
    color: 0x6f5335,
    roughness: 0.85,
    metalness: 0.05,
    side: THREE.DoubleSide,
    transparent: false,
    depthWrite: true,
  });

  const claimedJumps = new Set<TrackTriggerBox>();
  const removedColMeshes = new Set<THREE.Mesh>();

  for (let idx = 0; idx < slops.length; idx++) {
    const { platform, slop, rim } = findPlatformAndRim(slops[idx]);
    platform.updateMatrixWorld(true);

    // Measure slop local geometry bounds and low vs high local Y
    slop.geometry.computeBoundingBox();
    const sbb = slop.geometry.boundingBox;
    if (!sbb || sbb.isEmpty()) continue;
    const scx = (sbb.min.x + sbb.max.x) * 0.5;
    const scy = (sbb.min.y + sbb.max.y) * 0.5;
    const scz = (sbb.min.z + sbb.max.z) * 0.5;
    const sx = Math.max(0.5, sbb.max.x - sbb.min.x);
    const sy = Math.max(0.5, sbb.max.y - sbb.min.y);
    const sz = Math.max(0.5, sbb.max.z - sbb.min.z);

    // Make wooden sides opaque & double-sided
    const sm = Array.isArray(slop.material) ? slop.material : [slop.material];
    for (const m of sm) {
      if (m) {
        m.side = THREE.DoubleSide;
        m.transparent = false;
        m.depthWrite = true;
      }
    }

    // Determine low and high ends of slop_sta02 in world space
    const slopEndA = new THREE.Vector3(scx, sbb.min.y, scz).applyMatrix4(slop.matrixWorld);
    const slopEndB = new THREE.Vector3(scx, sbb.max.y, scz).applyMatrix4(slop.matrixWorld);
    const minYIsHigh = slopEndA.y >= slopEndB.y;
    const highLocalY = minYIsHigh ? sbb.min.y : sbb.max.y;

    // Attach solid wood rear backplate + short foundation skirt directly inside slop_sta02 local space
    if (!slop.getObjectByName(`solid-ramp-back-${idx}`)) {
      const backGeo = new THREE.PlaneGeometry(Math.max(0.4, sx - 0.04), sz);
      const backMesh = new THREE.Mesh(backGeo, backMat);
      backMesh.name = `solid-ramp-back-${idx}`;
      backMesh.position.set(scx, highLocalY, scz);
      backMesh.rotation.x = Math.PI / 2;
      slop.add(backMesh);

      const skirtGeo = new THREE.BoxGeometry(Math.max(0.4, sx - 0.08), Math.max(0.4, sy - 0.08), 1.15);
      const skirtMesh = new THREE.Mesh(skirtGeo, backMat);
      skirtMesh.name = `solid-ramp-skirt-${idx}`;
      skirtMesh.position.set(scx, scy, sbb.min.z - 0.55);
      slop.add(skirtMesh);
    }

    // Build opaque deck mesh inside Object01 (or fallback above slop if no Object01)
    let deckMesh: THREE.Mesh;
    let entryLocalInPlat = new THREE.Vector3();
    let exitLocalInPlat = new THREE.Vector3();
    let leftLocalInPlat = new THREE.Vector3();
    let rightLocalInPlat = new THREE.Vector3();

    if (rim) {
      const rm = Array.isArray(rim.material) ? rim.material : [rim.material];
      for (const m of rm) {
        if (m) m.side = THREE.DoubleSide;
      }
      rim.geometry.computeBoundingBox();
      const rbb = rim.geometry.boundingBox!;
      const rcx = (rbb.min.x + rbb.max.x) * 0.5;
      const rcy = (rbb.min.y + rbb.max.y) * 0.5;
      const rcz = (rbb.min.z + rbb.max.z) * 0.5;
      const rw = Math.max(1.0, rbb.max.x - rbb.min.x - 0.04);
      const rh = Math.max(1.0, rbb.max.y - rbb.min.y - 0.04);

      const wPlusY = new THREE.Vector3(rcx, rbb.max.y, rcz).applyMatrix4(rim.matrixWorld);
      const wMinusY = new THREE.Vector3(rcx, rbb.min.y, rcz).applyMatrix4(rim.matrixWorld);
      const plusYIsHigh = wPlusY.y >= wMinusY.y;

      const existingDeck = rim.getObjectByName(`solid-ramp-deck-${idx}`) as THREE.Mesh | undefined;
      if (existingDeck) {
        deckMesh = existingDeck;
      } else {
        const deckGeo = new THREE.PlaneGeometry(rw, rh);
        if (!plusYIsHigh) {
          // Flip V so chevrons always point uphill
          const uv = deckGeo.getAttribute('uv');
          for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
          uv.needsUpdate = true;
        }
        deckMesh = new THREE.Mesh(deckGeo, deckMat);
        deckMesh.name = `solid-ramp-deck-${idx}`;
        // Offset along local Z away from underside so silver rivets stay crisp on side rails
        deckMesh.position.set(rcx, rcy, rcz - 0.015);
        rim.add(deckMesh);
      }

      const invPlat = platform.matrixWorld.clone().invert();
      const toPlat = (lx: number, ly: number, lz: number) =>
        new THREE.Vector3(lx, ly, lz).applyMatrix4(rim.matrixWorld).applyMatrix4(invPlat);
      const lowRimY = plusYIsHigh ? rbb.min.y : rbb.max.y;
      const highRimY = plusYIsHigh ? rbb.max.y : rbb.min.y;
      entryLocalInPlat = toPlat(rcx, lowRimY, rcz);
      exitLocalInPlat = toPlat(rcx, highRimY, rcz);
      leftLocalInPlat = toPlat(rbb.min.x, lowRimY, rcz);
      rightLocalInPlat = toPlat(rbb.max.x, lowRimY, rcz);
    } else {
      // Fallback: cover top face of slop directly
      const lowLocalY = minYIsHigh ? sbb.max.y : sbb.min.y;
      const deckGeo = new THREE.BufferGeometry();
      const x0 = sbb.min.x + 0.04;
      const x1 = sbb.max.x - 0.04;
      deckGeo.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(
          [
            x0, lowLocalY, sbb.min.z + 0.03,
            x1, highLocalY, sbb.max.z + 0.03,
            x1, lowLocalY, sbb.min.z + 0.03,
            x0, lowLocalY, sbb.min.z + 0.03,
            x0, highLocalY, sbb.max.z + 0.03,
            x1, highLocalY, sbb.max.z + 0.03,
          ],
          3,
        ),
      );
      deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1], 2));
      deckGeo.computeVertexNormals();
      deckMesh = new THREE.Mesh(deckGeo, deckMat);
      deckMesh.name = `solid-ramp-deck-${idx}`;
      slop.add(deckMesh);

      const invPlat = platform.matrixWorld.clone().invert();
      const toPlat = (lx: number, ly: number, lz: number) =>
        new THREE.Vector3(lx, ly, lz).applyMatrix4(slop.matrixWorld).applyMatrix4(invPlat);
      entryLocalInPlat = toPlat(scx, lowLocalY, sbb.min.z);
      exitLocalInPlat = toPlat(scx, highLocalY, sbb.max.z);
      leftLocalInPlat = toPlat(sbb.min.x, lowLocalY, sbb.min.z);
      rightLocalInPlat = toPlat(sbb.max.x, lowLocalY, sbb.min.z);
    }

    platform.updateMatrixWorld(true);
    const origEntryW = entryLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const origExitW = exitLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const origLeftW = leftLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const origRightW = rightLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const origMidW = origEntryW.clone().add(origExitW).multiplyScalar(0.5);

    // Pair metadata trigger and remove duplicate old ramp collision meshes near origMidW
    let pairedJump: TrackTriggerBox | undefined;
    let bestJumpDist = 196;
    for (const jp of meta.jumpPlatforms) {
      if (claimedJumps.has(jp)) continue;
      const d2 = (jp.pos[0] - origMidW.x) ** 2 + (jp.pos[2] - origMidW.z) ** 2;
      if (d2 < bestJumpDist) {
        bestJumpDist = d2;
        pairedJump = jp;
      }
    }
    if (pairedJump) claimedJumps.add(pairedJump);

    for (const oldCol of oldRampColMeshes) {
      if (removedColMeshes.has(oldCol.mesh)) continue;
      const d2 = (oldCol.center.x - origMidW.x) ** 2 + (oldCol.center.z - origMidW.z) ** 2;
      if (d2 < 81) {
        oldCol.mesh.parent?.remove(oldCol.mesh);
        removedColMeshes.add(oldCol.mesh);
      }
    }

    const origClimb = new THREE.Vector2(origExitW.x - origEntryW.x, origExitW.z - origEntryW.z);
    const rampLen = Math.max(2.0, origClimb.length());
    origClimb.normalize();
    const rampWidth = Math.max(2.5, Math.hypot(origRightW.x - origLeftW.x, origRightW.z - origLeftW.z));

    // Check orientation and cliff overhang relative to road
    const yHint = origEntryW.y;
    const origEntryY = sampleTerrainY(origEntryW.x, yHint, origEntryW.z);
    const origExitY = sampleTerrainY(origExitW.x, origExitW.y, origExitW.z);
    const origLeftY = sampleTerrainY(origLeftW.x, yHint, origLeftW.z);
    const origRightY = sampleTerrainY(origRightW.x, yHint, origRightW.z);

    const sample = graph.projectPosition(origMidW.x, origMidW.z, origMidW.y);
    const loopPt = graph.getMainLoopPointAtS(sample.s);
    const tx = loopPt.tangentX;
    const tz = loopPt.tangentZ;
    const rx = -tz;
    const rz = tx;

    const angDot = THREE.MathUtils.clamp(origClimb.x * tx + origClimb.y * tz, -1, 1);
    const angErrDeg = THREE.MathUtils.radToDeg(Math.acos(angDot));
    const edgesMissing =
      origEntryY === undefined ||
      origExitY === undefined ||
      origLeftY === undefined ||
      origRightY === undefined;
    const farOffCenter = Math.abs(sample.lateralOffset) > Math.max(5.5, sample.roadWidth * 0.55);

    if (edgesMissing || farOffCenter || angErrDeg > 10.0) {
      const targetYaw = Math.atan2(tx, tz);
      const curYaw = Math.atan2(origClimb.x, origClimb.y);
      const deltaYaw = Math.atan2(Math.sin(targetYaw - curYaw), Math.cos(targetYaw - curYaw));
      rotateObjectAroundWorldY(platform, origMidW, deltaYaw);

      let shiftX = 0;
      let shiftZ = 0;
      const halfW = rampWidth * 0.45;
      const alignedAtOrig =
        !farOffCenter &&
        sampleTerrainY(origMidW.x, yHint, origMidW.z) !== undefined &&
        sampleTerrainY(origMidW.x + rx * halfW, yHint, origMidW.z + rz * halfW) !== undefined &&
        sampleTerrainY(origMidW.x - rx * halfW, yHint, origMidW.z - rz * halfW) !== undefined;
      if (!alignedAtOrig) {
        shiftX = loopPt.pos.x - origMidW.x;
        shiftZ = loopPt.pos.z - origMidW.z;
      }

      const cx = origMidW.x + shiftX;
      const cz = origMidW.z + shiftZ;
      const cY = sampleTerrainY(cx, yHint, cz) ?? yHint;

      // Measure usable width along track normal to eliminate any cliff / lava overhang
      let leftSpan = 0;
      let rightSpan = 0;
      for (let d = 0.75; d <= 14; d += 0.75) {
        if (sampleTerrainY(cx + rx * d, cY, cz + rz * d) !== undefined) leftSpan = d;
        else break;
      }
      for (let d = 0.75; d <= 14; d += 0.75) {
        if (sampleTerrainY(cx - rx * d, cY, cz - rz * d) !== undefined) rightSpan = d;
        else break;
      }
      const usableSpan = leftSpan + rightSpan;
      if (usableSpan >= 3.5) {
        const desiredW = Math.min(rampWidth, usableSpan * 0.84);
        const widthRatio = THREE.MathUtils.clamp(desiredW / rampWidth, 0.58, 1.0);
        if (widthRatio < 0.99) {
          platform.scale.z *= widthRatio;
        }
        const halfFinal = (rampWidth * widthRatio) * 0.52;
        const minShift = -rightSpan + halfFinal;
        const maxShift = leftSpan - halfFinal;
        const latShift =
          minShift <= maxShift
            ? THREE.MathUtils.clamp(0, minShift, maxShift)
            : (leftSpan - rightSpan) * 0.5;
        shiftX += rx * latShift;
        shiftZ += rz * latShift;
      }

      if (platform.parent && (Math.abs(shiftX) > 1e-3 || Math.abs(shiftZ) > 1e-3)) {
        const pWorld = new THREE.Vector3();
        platform.getWorldPosition(pWorld);
        pWorld.x += shiftX;
        pWorld.z += shiftZ;
        platform.parent.worldToLocal(pWorld);
        platform.position.copy(pWorld);
      }
      platform.updateMatrixWorld(true);
    }

    // Ground every ramp cleanly onto terrain at its entry lip (no floating!)
    const entryW = entryLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const exitW = exitLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const leftW = leftLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const rightW = rightLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const midW = entryW.clone().add(exitW).multiplyScalar(0.5);
    const climbDir = new THREE.Vector2(exitW.x - entryW.x, exitW.z - entryW.z).normalize();

    const ySamples: number[] = [];
    for (const pt of [
      entryW,
      leftW,
      rightW,
      new THREE.Vector3(entryW.x - climbDir.x * 1.4, entryW.y, entryW.z - climbDir.y * 1.4),
    ]) {
      const syVal = sampleTerrainY(pt.x, entryW.y, pt.z);
      if (syVal !== undefined) ySamples.push(syVal);
    }
    const midTerrainY = sampleTerrainY(midW.x, entryW.y, midW.z);
    if (ySamples.length === 0 && midTerrainY !== undefined) ySamples.push(midTerrainY);

    if (ySamples.length > 0 && platform.parent) {
      const targetEntryY = Math.min(...ySamples) - 0.05;
      const worldDeltaY = targetEntryY - entryW.y;
      if (Math.abs(worldDeltaY) > 0.015) {
        const pWorld = new THREE.Vector3();
        platform.getWorldPosition(pWorld);
        pWorld.y += worldDeltaY;
        platform.parent.worldToLocal(pWorld);
        // Copy full local vector because MK1 / pirate_ship parent groups are rotated -90° around X
        platform.position.copy(pWorld);
        platform.updateMatrixWorld(true);
      }
    }

    // Bake solid drivable collision mesh directly from deckMesh's final world transform
    deckMesh.updateMatrixWorld(true);
    const colGeom = deckMesh.geometry.clone();
    for (const attr of Object.keys(colGeom.attributes)) {
      if (attr !== 'position') colGeom.deleteAttribute(attr);
    }
    const colMesh = new THREE.Mesh(colGeom, backMat);
    colMesh.name = `road__solid_ramp_${idx}`;
    colMesh.applyMatrix4(deckMesh.matrixWorld);
    collision.add(colMesh);
    collision.updateMatrixWorld(true);

    // Sync jumpPlatform trigger metadata with final grounded ramp
    const fEntryW = entryLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const fExitW = exitLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const fLeftW = leftLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const fRightW = rightLocalInPlat.clone().applyMatrix4(platform.matrixWorld);
    const finalWidth = Math.max(2.5, Math.hypot(fRightW.x - fLeftW.x, fRightW.z - fLeftW.z));
    const finalClimb = new THREE.Vector2(fExitW.x - fEntryW.x, fExitW.z - fEntryW.z);
    const finalLen = Math.max(2.5, finalClimb.length());
    finalClimb.normalize();
    const rampHeight = Math.max(1.0, Math.abs(fExitW.y - fEntryW.y));

    const worldSizeX = Math.abs(finalClimb.y) * finalWidth + Math.abs(finalClimb.x) * finalLen;
    const worldSizeZ = Math.abs(finalClimb.x) * finalWidth + Math.abs(finalClimb.y) * finalLen;
    const trigSize: [number, number, number] = [
      Math.max(4.5, worldSizeX),
      Math.max(3.8, rampHeight + 2.2),
      Math.max(3.5, worldSizeZ),
    ];
    const trigPos: [number, number, number] = [
      fEntryW.x + finalClimb.x * (finalLen * 0.65),
      (fEntryW.y + fExitW.y) * 0.5 + 0.5,
      fEntryW.z + finalClimb.y * (finalLen * 0.65),
    ];

    if (pairedJump) {
      pairedJump.pos = trigPos;
      pairedJump.forward = [finalClimb.x, 0, finalClimb.y];
      pairedJump.size = trigSize;
    } else {
      meta.jumpPlatforms.push({
        pos: trigPos,
        forward: [finalClimb.x, 0, finalClimb.y],
        size: trigSize,
      });
    }
  }
}

/**
 * Add grounded solid chevron ramps to tracks that lack authored slop_sta02 ramps in their GLB
 * (specifically Sky / MK1 Sky and MK1 Volcano).
 */
export function installProceduralTrackRamps(
  meta: TrackMeta,
  visual: THREE.Group,
  collision: THREE.Group,
  animatedMats: AnimatedUvMat[],
  baseKey: string,
): void {
  const isSky = baseKey === 'sky';
  const isMk1Volcano = meta.id === 'mk1_volcano';
  if (!isSky && !isMk1Volcano) return;

  const graph = new RaceGraph(meta);
  if (graph.lapLength <= 20 || meta.raceGraph.nodes.length < 20) return;

  collision.updateMatrixWorld(true);
  visual.updateMatrixWorld(true);
  const terrainMeshes: THREE.Object3D[] = [];
  collision.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const nl = (obj.name || '').toLowerCase();
    if (!isRampOnlyCollisionName(nl) && (nl.startsWith('road__') || nl.startsWith('offroad__'))) {
      terrainMeshes.push(obj);
    }
  });
  if (terrainMeshes.length === 0) return;

  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const probe = new THREE.Vector3();
  const sampleY = (x: number, yHint: number, z: number): number | undefined => {
    ray.far = 60;
    ray.set(probe.set(x, yHint + 24, z), down);
    const hits = ray.intersectObjects(terrainMeshes, false);
    if (hits.length === 0) return undefined;
    let best = hits[0].point.y;
    let bestD = Math.abs(best - yHint);
    for (let i = 1; i < hits.length; i++) {
      const d = Math.abs(hits[i].point.y - yHint);
      if (d < bestD) {
        bestD = d;
        best = hits[i].point.y;
      }
    }
    return best;
  };

  const deckTex = createSolidRampTexture();
  animatedMats.push({ map: deckTex, speedX: 0, speedY: -1.45 });
  const deckMat = new THREE.MeshStandardMaterial({
    map: deckTex,
    roughness: 0.44,
    metalness: 0.18,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x6f5335,
    roughness: 0.85,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x8ea2ba,
    roughness: 0.35,
    metalness: 0.55,
    side: THREE.DoubleSide,
  });

  const targetFractions = isSky ? [0.27, 0.54, 0.78] : [0.22, 0.64];
  const mirrorX = visual.scale.x < 0 ? -1 : 1;
  const sg0 = meta.startGrid[0]?.pos ?? [0, 0, 0];

  for (let idx = 0; idx < targetFractions.length; idx++) {
    const baseS = targetFractions[idx] * graph.lapLength;
    let chosen: { x: number; y: number; z: number; tx: number; tz: number } | undefined;

    for (let offset = 0; offset <= 120; offset += 8) {
      const s = (baseS + offset) % graph.lapLength;
      const pt = graph.getMainLoopPointAtS(s);
      const bx = pt.pos.x;
      const bz = pt.pos.z;
      if ((bx - sg0[0]) ** 2 + (bz - sg0[2]) ** 2 < 45 * 45) continue;
      if (isSky && bx * mirrorX > 90 && bz > -195 && bz < -45) continue;

      const ptNext = graph.getMainLoopPointAtS((s + 7) % graph.lapLength);
      const ptPrev = graph.getMainLoopPointAtS((s - 5 + graph.lapLength) % graph.lapLength);
      const rx = -pt.tangentZ;
      const rz = pt.tangentX;
      const yHint = isSky ? 160 : 5;
      const yc = sampleY(bx, yHint, bz);
      const yf = sampleY(ptNext.pos.x, yc ?? yHint, ptNext.pos.z);
      const yb = sampleY(ptPrev.pos.x, yc ?? yHint, ptPrev.pos.z);
      const yl = sampleY(bx + rx * 4.5, yc ?? yHint, bz + rz * 4.5);
      const yr = sampleY(bx - rx * 4.5, yc ?? yHint, bz - rz * 4.5);
      if (yc === undefined || yf === undefined || yb === undefined || yl === undefined || yr === undefined) continue;
      if (Math.abs(yf - yb) > 2.2) continue; // Prefer relatively level stretches
      const dot = pt.tangentX * ptNext.tangentX + pt.tangentZ * ptNext.tangentZ;
      if (dot < 0.94) continue; // Straightaways only

      chosen = { x: bx, y: Math.min(yc, yb, yl, yr) - 0.04, z: bz, tx: pt.tangentX, tz: pt.tangentZ };
      break;
    }

    if (!chosen) continue;

    const rw = 8.4;
    const rl = 5.4;
    const rh = 1.95;
    const x0 = -rw * 0.5;
    const x1 = rw * 0.5;
    const z0 = -rl * 0.5;
    const z1 = rl * 0.5;

    const group = new THREE.Group();
    group.name = `proc-ramp-${idx}`;
    const localPos = visual.worldToLocal(new THREE.Vector3(chosen.x, chosen.y, chosen.z));
    group.position.copy(localPos);
    group.rotation.set(0, Math.atan2(chosen.tx * mirrorX, chosen.tz), 0);

    // Top animated chevron deck (local +Z uphill)
    const deckGeo = new THREE.BufferGeometry();
    deckGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          x0, 0.05, z0, x1, rh, z1, x1, 0.05, z0,
          x0, 0.05, z0, x0, rh, z1, x1, rh, z1,
        ],
        3,
      ),
    );
    deckGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1], 2));
    deckGeo.computeVertexNormals();
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    group.add(deckMesh);

    // Side rails + wooden wedge sides + rear panel + base skirt
    const sideGeo = new THREE.BufferGeometry();
    sideGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          // Left triangle + skirt
          x0, -0.5, z0, x0, rh, z1, x0, -0.5, z1,
          // Right triangle + skirt
          x1, -0.5, z0, x1, -0.5, z1, x1, rh, z1,
          // Rear wall
          x0, -0.5, z1, x0, rh, z1, x1, rh, z1,
          x0, -0.5, z1, x1, rh, z1, x1, -0.5, z1,
        ],
        3,
      ),
    );
    sideGeo.computeVertexNormals();
    group.add(new THREE.Mesh(sideGeo, woodMat));

    const railGeo = new THREE.BoxGeometry(0.32, 0.16, Math.hypot(rl, rh));
    const slopeAngle = Math.atan2(rh, rl);
    for (const sx of [x0 + 0.16, x1 - 0.16]) {
      const rail = new THREE.Mesh(railGeo, rimMat);
      rail.position.set(sx, (0.05 + rh) * 0.5 + 0.04, 0);
      rail.rotation.x = -slopeAngle;
      group.add(rail);
    }

    visual.add(group);
    group.updateMatrixWorld(true);

    // Add matching solid road collision deck
    const colGeo = deckGeo.clone();
    for (const attr of Object.keys(colGeo.attributes)) {
      if (attr !== 'position') colGeo.deleteAttribute(attr);
    }
    const colMesh = new THREE.Mesh(colGeo, woodMat);
    colMesh.name = `road__proc_ramp_${idx}`;
    colMesh.applyMatrix4(group.matrixWorld);
    collision.add(colMesh);
    collision.updateMatrixWorld(true);

    const worldSizeX = Math.abs(chosen.tz) * rw + Math.abs(chosen.tx) * rl;
    const worldSizeZ = Math.abs(chosen.tx) * rw + Math.abs(chosen.tz) * rl;
    meta.jumpPlatforms.push({
      pos: [chosen.x + chosen.tx * (rl * 0.55), chosen.y + rh * 0.65, chosen.z + chosen.tz * (rl * 0.55)],
      forward: [chosen.tx, 0, chosen.tz],
      size: [Math.max(5.5, worldSizeX), 4.2, Math.max(4.5, worldSizeZ)],
      hSpeed: 46,
    });
  }

  // Paint visible animated boost strips at all speedUps on MK1 Volcano
  if (isMk1Volcano) {
    for (let bi = 0; bi < meta.speedUps.length; bi++) {
      const sp = meta.speedUps[bi];
      const by = sampleY(sp.pos[0], sp.pos[1], sp.pos[2]);
      if (by === undefined) continue;
      const fx = sp.forward?.[0] ?? 0;
      const fz = sp.forward?.[2] ?? 1;
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 5.2), deckMat);
      strip.name = `mk1-volcano-boost-${bi}`;
      const localPos = visual.worldToLocal(new THREE.Vector3(sp.pos[0], by + 0.04, sp.pos[2]));
      strip.position.copy(localPos);
      strip.rotation.order = 'YXZ';
      strip.rotation.set(-Math.PI / 2, Math.atan2(fx * mirrorX, fz), 0);
      visual.add(strip);
    }
  }
}
