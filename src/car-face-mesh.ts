import * as THREE from 'three';
import type { Face, Point } from './trial/view-car.ts';

const colors = new Map<string, THREE.Color>();

function faceColor(css: string): THREE.Color {
  let color = colors.get(css);
  if (!color) {
    color = new THREE.Color(css);
    colors.set(css, color);
  }
  return color;
}

function outlinePlane(points: readonly Point[]): THREE.Vector2[] {
  const normal = new THREE.Vector3();
  for (const [i, a] of points.entries()) {
    const b = points[(i + 1) % points.length];
    normal.x += (a.y - b.y) * (a.z + b.z);
    normal.y += (a.z - b.z) * (a.x + b.x);
    normal.z += (a.x - b.x) * (a.y + b.y);
  }
  const x = Math.abs(normal.x), y = Math.abs(normal.y), z = Math.abs(normal.z);
  if (x >= y && x >= z) return points.map(p => new THREE.Vector2(p.y, p.z));
  if (y >= z) return points.map(p => new THREE.Vector2(p.z, p.x));
  return points.map(p => new THREE.Vector2(p.x, p.y));
}

/** Reuse GPU buffers for the moving hubs, sidewalls and links of the player car. */
export class CarFaceMesh {
  readonly mesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    // The stand paints already shaded faces in sRGB. City lighting and tone mapping
    // would shade those colors a second time.
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false }),
  );
  private positions = new Float32Array(0);
  private colors = new Float32Array(0);
  private count = 0;

  constructor(private readonly moving = false) {
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = !moving;
  }

  draw(faces: readonly Face[]): void {
    const maxVertices = faces.reduce((n, face) => n + Math.max(0, face.points.length - 2) * 3, 0);
    if (maxVertices * 3 > this.positions.length) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = new THREE.BufferGeometry();
      this.positions = new Float32Array(maxVertices * 3);
      this.colors = new Float32Array(maxVertices * 3);
      const attributes = {
        position: new THREE.BufferAttribute(this.positions, 3),
        color: new THREE.BufferAttribute(this.colors, 3),
        normal: new THREE.BufferAttribute(new Float32Array(maxVertices * 3), 3),
      };
      for (const [name, attribute] of Object.entries(attributes)) {
        if (this.moving) attribute.setUsage(THREE.DynamicDrawUsage);
        this.mesh.geometry.setAttribute(name, attribute);
      }
    }

    this.count = 0;
    for (const { points, color: css } of faces) {
      const color = faceColor(css);
      if (!this.moving && points.length > 4) {
        // The side panel is concave at the wheel arches.
        for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outlinePlane(points), [])) {
          this.triangle(points[a], points[b], points[c], color);
        }
      } else {
        for (let i = 1; i + 1 < points.length; i++) this.triangle(points[0], points[i], points[i + 1], color);
      }
    }
    this.mesh.geometry.setDrawRange(0, this.count);
    for (const attribute of Object.values(this.mesh.geometry.attributes)) attribute.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
    if (!this.moving) this.mesh.geometry.computeBoundingSphere();
  }

  private triangle(a: Point, b: Point, c: Point, color: THREE.Color): void {
    for (const p of [a, b, c]) {
      const i = this.count++ * 3;
      this.positions[i] = p.x;
      this.positions[i + 1] = p.y;
      this.positions[i + 2] = p.z;
      this.colors[i] = color.r;
      this.colors[i + 1] = color.g;
      this.colors[i + 2] = color.b;
    }
  }
}
