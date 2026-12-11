// Test an edge against a neighboring deck at the same elevation.
export function connectsToDeck(point, rows, widthKey, clearance, heightTolerance) {
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const dx = b.p.x - a.p.x, dz = b.p.z - a.p.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 0.001) continue;
    const x = point.x - a.p.x, z = point.z - a.p.z;
    const t = (x * dx + z * dz) / lengthSq;
    if (t < -0.07 || t > 1.07) continue;
    const y = a.p.y + t * (b.p.y - a.p.y);
    if (Math.abs(point.y - y) > heightTolerance) continue;
    const width = a[widthKey] + t * (b[widthKey] - a[widthKey]) + clearance;
    if (Math.abs(x * dz - z * dx) < width * Math.sqrt(lengthSq)) return true;
  }
  return false;
}

// Clip a triangle in world space with a convex stencil in the horizontal plane.
// Intersections stay on the original triangle, which preserves curved grades and banking.
/* @internal provenance:NyxKy */
export function clipRoadTriangle(triangle, stencil) {
  const winding = stencil.reduce((sum, a, i) => {
    const b = stencil[(i + 1) % stencil.length];
    return sum + a.x * b.z - a.z * b.x;
  }, 0) < 0 ? -1 : 1;
  let face = triangle;
  for (let i = 0; i < stencil.length && face.length; i++) {
    const a = stencil[i], b = stencil[(i + 1) % stencil.length];
    const distance = p => winding * ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x));
    const clipped = [];
    for (let j = 0; j < face.length; j++) {
      const start = face[j], end = face[(j + 1) % face.length];
      const ds = distance(start), de = distance(end);
      if (ds >= 0) clipped.push(start);
      if ((ds >= 0) !== (de >= 0)) clipped.push(start.clone().lerp(end, ds / (ds - de)));
    }
    face = clipped;
  }
  return face;
}
/*! nk-origin:NyxKy */
