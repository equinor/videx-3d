import {
  GeoTileTextures,
  type GeoTileContent,
  type GeoTileFormat,
} from './geo-tile-layer';

type Held = { slot: number; used: number };

/**
 * Contents made per square (`SquareContents`) on the GPU in one renderer: a texture array of one
 * size and format shared by every layer drawing such contents there, each layer's squares in
 * slots of their own (by the layer's `owner`), the least recently used of any layer's let go
 * when all are taken — never one drawn this frame or the last. Shared, the layers take one
 * sampler and could be drawn as one later (documents/working/tiles-redesign.md, "Draped vector layers,
 * per pixel").
 */
export class GeoSquareSlots {
  readonly textures: GeoTileTextures;
  readonly format: GeoTileFormat;
  private readonly owners = new Map<object, Map<number, Held>>();
  private frame = 0;
  private stamp = NaN;
  users = 0;

  constructor(slots: number, size: number, format: GeoTileFormat) {
    this.format = format;
    this.textures = new GeoTileTextures(slots, size, format);
  }

  /** A new frame when `stamp` (the frame's time, the same for every layer in it) changes. */
  advance(stamp: number) {
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    this.frame++;
  }

  /** `owner`'s square `key` in a slot, put in if it has none; -1 while every slot is drawn. */
  slotOf(owner: object, key: number, content: GeoTileContent): number {
    let mine = this.owners.get(owner);
    if (!mine) {
      mine = new Map();
      this.owners.set(owner, mine);
    }
    const held = mine.get(key);
    if (held) {
      held.used = this.frame;
      return held.slot;
    }
    let slot = this.textures.put(content);
    if (slot < 0 && this.evictOldest()) slot = this.textures.put(content);
    if (slot >= 0) mine.set(key, { slot, used: this.frame });
    return slot;
  }

  /** `owner`'s squares drawn this frame without putting any in: kept over others. */
  touch(owner: object, keys: readonly number[]) {
    const mine = this.owners.get(owner);
    if (!mine) return;
    for (let i = 0; i < keys.length; i++) {
      const held = mine.get(keys[i]);
      if (held) held.used = this.frame;
    }
  }

  /** Every slot of `owner`'s freed: its contents changed, or it is gone. */
  release(owner: object) {
    const mine = this.owners.get(owner);
    if (!mine) return;
    for (const { slot } of mine.values()) this.textures.release(slot);
    this.owners.delete(owner);
  }

  dispose() {
    for (const mine of this.owners.values())
      for (const { slot } of mine.values()) this.textures.release(slot);
    this.owners.clear();
    this.textures.dispose();
  }

  private evictOldest(): boolean {
    let from: Map<number, Held> | null = null;
    let key = -1;
    let oldest = Infinity;
    for (const mine of this.owners.values())
      for (const [k, held] of mine)
        if (held.used < this.frame - 1 && held.used < oldest) {
          oldest = held.used;
          from = mine;
          key = k;
        }
    if (!from) return false;
    this.textures.release(from.get(key)!.slot);
    from.delete(key);
    return true;
  }
}

const shared = new WeakMap<object, Map<string, GeoSquareSlots>>();
const nameOf = (size: number, format: GeoTileFormat) =>
  `${size}:${JSON.stringify(format)}`;

/**
 * The square slots of this size and format in `renderer`, made by the first to ask. Held by
 * {@link retainGeoSquareSlots} (from an effect) and let go by {@link releaseGeoSquareSlots}:
 * disposed as the last lets go, and made again (uploaded anew) if asked for after.
 */
export function geoSquareSlotsOf(
  renderer: object,
  slots: number,
  size: number,
  format: GeoTileFormat,
): GeoSquareSlots {
  let kinds = shared.get(renderer);
  if (!kinds) {
    kinds = new Map();
    shared.set(renderer, kinds);
  }
  const name = nameOf(size, format);
  let found = kinds.get(name);
  if (!found) {
    found = new GeoSquareSlots(slots, size, format);
    kinds.set(name, found);
  }
  return found;
}

/** One user more of `slots` in `renderer`. */
export function retainGeoSquareSlots(renderer: object, slots: GeoSquareSlots) {
  slots.users++;
  let kinds = shared.get(renderer);
  if (!kinds) {
    kinds = new Map();
    shared.set(renderer, kinds);
  }
  const name = nameOf(slots.textures.size, slots.format);
  if (!kinds.has(name)) kinds.set(name, slots);
}

/** One user of `slots` in `renderer` less: its textures disposed with the last. */
export function releaseGeoSquareSlots(renderer: object, slots: GeoSquareSlots) {
  if (--slots.users > 0) return;
  slots.dispose();
  const kinds = shared.get(renderer);
  const name = nameOf(slots.textures.size, slots.format);
  if (kinds?.get(name) === slots) kinds.delete(name);
}
