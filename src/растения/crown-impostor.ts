import * as THREE from 'three';

export const CARD_START = 165, CARD_END = 205;
export const TILT_LOW = 0.21, TILT_HIGH = 0.33;
export const cardShareGLSL = `
float cardShare(vec3 eye, vec3 root) {
  float d = distance(eye.xz, root.xz);
  float slope = abs(eye.y - root.y) / max(d, 1.);
  return smoothstep(${CARD_START}., ${CARD_END}., d) * (1. - smoothstep(${TILT_LOW}, ${TILT_HIGH}, slope));
}`;

/** Conservative bounds. Both silhouettes are submitted during the transition;
 * the shader chooses their complementary coverage per tree and per pixel. */
export function crownLevels(roots: THREE.Box3, eye: THREE.Vector3, fullyDetailed: number) {
  const dx = Math.max(roots.min.x - eye.x, 0, eye.x - roots.max.x);
  const dz = Math.max(roots.min.z - eye.z, 0, eye.z - roots.max.z);
  const maxH = Math.max(eye.y - roots.min.y, roots.max.y - eye.y);
  // One horizontal component already bounds both radial distances from below.
  // Beyond both transitions, even the steepest root can only use the card.
  const lower = Math.max(dx, dz);
  if (lower >= CARD_END && lower > fullyDetailed && maxH <= TILT_LOW * lower &&
      Number.isFinite(lower) && !roots.isEmpty()) return 2;
  const near = Math.hypot(dx, dz);
  const far = Math.hypot(Math.max(eye.x - roots.min.x, roots.max.x - eye.x),
    Math.max(eye.z - roots.min.z, roots.max.z - eye.z));
  if (far <= fullyDetailed) return 0;
  const minH = Math.max(roots.min.y - eye.y, 0, eye.y - roots.max.y);
  const model = near < CARD_END || maxH > TILT_LOW * near;
  const card = far > CARD_START && minH < TILT_HIGH * far;
  return Number(model) | (Number(card) << 1);
}

/** Eight silhouettes of the actual mature crown, including its trunk. Used
 * only for distant, near-horizontal views; close and overhead views stay 3D. */
export function crownImpostor(source: THREE.BufferGeometry, dither: string) {
  const pos = source.getAttribute('position'), colors = source.getAttribute('color');
  const indices = source.index!;
  const views = 8, size = 96, pad = 2;
  let radius = 0, bottom = Infinity, top = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    radius = Math.max(radius, Math.hypot(pos.getX(i), pos.getZ(i)));
    bottom = Math.min(bottom, pos.getY(i)); top = Math.max(top, pos.getY(i));
  }
  const canvas = document.createElement('canvas');
  canvas.width = size * views; canvas.height = size;
  const ctx = canvas.getContext('2d')!, tint = new THREE.Color();
  const normals = source.getAttribute('normal');
  for (let v = 0; v < views; v++) {
    const angle = v * 2 * Math.PI / views, sn = Math.sin(angle), cs = Math.cos(angle);
    const points = Array.from({ length: pos.count }, (_, i) => ({
      x: size * v + pad + (0.5 + (pos.getX(i) * cs - pos.getZ(i) * sn) / (radius * 2)) * (size - pad * 2),
      y: pad + (top - pos.getY(i)) / (top - bottom) * (size - pad * 2),
      depth: pos.getX(i) * sn + pos.getZ(i) * cs,
    }));
    const triangles = [];
    for (let i = 0; i < indices.count; i += 3) {
      const ids = [indices.getX(i), indices.getX(i + 1), indices.getX(i + 2)];
      triangles.push({ ids, depth: points[ids[0]].depth + points[ids[1]].depth + points[ids[2]].depth });
    }
    triangles.sort((a, b) => a.depth - b.depth);
    for (const { ids } of triangles) {
      tint.setRGB(0, 0, 0);
      let up = 0;
      for (const i of ids) {
        tint.r += colors.getX(i); tint.g += colors.getY(i); tint.b += colors.getZ(i);
        up += normals.getY(i);
      }
      tint.multiplyScalar((0.85 + up * 0.06) / 3);
      ctx.fillStyle = ctx.strokeStyle = tint.getStyle();
      ctx.beginPath();
      ctx.moveTo(points[ids[0]].x, points[ids[0]].y);
      for (const i of ids.slice(1)) ctx.lineTo(points[i].x, points[i].y);
      ctx.closePath(); ctx.fill(); ctx.lineWidth = 0.65; ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.28 });
  material.onBeforeCompile = shader => {
    const varyings = 'varying vec2 vAltUv; varying float vAngleMix;\n';
    shader.vertexShader = cardShareGLSL + varyings + 'varying float vFade;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec2 eyeDir = normalize(cameraPosition.xz - instanceMatrix[3].xz);
      vec2 localDir = vec2(dot(eyeDir, normalize(instanceMatrix[0].xz)), dot(eyeDir, normalize(instanceMatrix[2].xz)));
      float view = mod(atan(localDir.x, localDir.y) * ${views / (2 * Math.PI)}, ${views}.0);
      float frame = floor(view);
      vAngleMix = smoothstep(0., 1., fract(view));
      vMapUv = (vec2(frame, 0.0) + uv) / vec2(${views}.0, 1.0);
      vAltUv = (vec2(mod(frame + 1., ${views}.0), 0.) + uv) / vec2(${views}.0, 1.);
      vFade = cardShare(cameraPosition, instanceMatrix[3].xyz);
    `).replace('#include <begin_vertex>', `
      vec2 right = vec2(localDir.y, -localDir.x);
      vec3 transformed = vec3(right.x * position.x, position.y, right.y * position.x);
    `).replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);');
    shader.fragmentShader = dither + varyings + shader.fragmentShader
      .replace('void main() {', 'void main() { if (vFade < bayer4(gl_FragCoord.xy)) discard;')
      .replace('#include <map_fragment>', `
        vec4 a = texture2D(map, vMapUv), b = texture2D(map, vAltUv);
        float coverage = mix(a.a, b.a, vAngleMix);
        vec3 tone = mix(a.rgb * a.a, b.rgb * b.a, vAngleMix) / max(coverage, 0.001);
        diffuseColor *= vec4(tone, coverage);`);
  };
  const padded = size / (size - pad * 2);
  const geometry = new THREE.PlaneGeometry(radius * 2 * padded, (top - bottom) * padded);
  geometry.translate(0, (top + bottom) / 2, 0);
  return { geometry, material };
}
