import inventory from './data/minties-trees.json' with { type: 'json' };
import { inside } from './geometry.ts';
import type { SourcePlacement } from './minties-block.ts';
import type { CourtyardTree } from './courtyard.ts';

// The municipality publishes the trunk survey and the crown polygon survey as
// separate layers. They share the group_id. A multi-stem crown is split at the
// nearest stem before measuring the major axis and its perpendicular width.
const kinds = ['липа', 'клён', 'берёза', 'тополь', 'рябина', 'сирень', 'изгородь', 'ель', 'сосна'] as const;
export type SurveyedPlant = (typeof kinds)[number];
export interface TreeSurvey {
  trunkOnly: boolean;
  stemId: number;
  crownId: number;
  model: SurveyedPlant;
  yaw: number;
  length: number;
  width: number;
  dx: number;
  dz: number;
  trunkM: number;
}
const closestSpecies = ['linden', 'maple', 'birch', 'maple', 'rowan', 'rowan', 'rowan', 'maple', 'maple'] as const;

export function surveyedTrees(t: SourcePlacement): (CourtyardTree & { blockId: number })[] {
  const trees: (CourtyardTree & { blockId: number })[] = [];
  const rotation = Math.atan2(t.b, t.a),
    scale = Math.hypot(t.a, t.b);
  for (const [stemId, x, z, , type, height, major, minor, angle, dx, dz, diameter, crownId] of inventory.rows) {
    const at = { x: t.tx + t.a * x - t.b * z, z: t.tz + t.b * x + t.a * z };
    if (!inside(at, t.clipPolygon)) continue;
    trees.push({
      at,
      blockId: t.blockId,
      species: closestSpecies[type],
      heightM: height * scale,
      crownM: Math.sqrt(major * minor) * scale,
      survey: {
        trunkOnly: major === 0,
        stemId,
        crownId,
        model: kinds[type],
        yaw: angle + rotation,
        length: major * scale,
        width: minor * scale,
        dx: t.a * dx - t.b * dz,
        dz: t.b * dx + t.a * dz,
        trunkM: (diameter * scale) / 100,
      },
    });
  }
  return trees;
}
