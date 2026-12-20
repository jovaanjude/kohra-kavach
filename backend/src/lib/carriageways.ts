/** Ids and lengths only, for handlers that do not need the geometry. */
import index from '#roads/index.json';

const lengths = new Map(index.roads.map((r) => [r.id, r.lengthM]));

export const carriagewayIds = [...lengths.keys()];

export function isOnCarriageway(id: string, chainage: number): boolean {
  const len = lengths.get(id);
  return len !== undefined && chainage >= 0 && chainage <= len;
}
