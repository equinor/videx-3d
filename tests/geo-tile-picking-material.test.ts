import { describe, expect, it } from 'vitest';
import { ShaderMaterial, Uniform } from 'three';
import { GeoTilePickingMaterial } from '../src/components/Layers/geo-tile-layer';

describe('GeoTilePickingMaterial', () => {
  // ⭐ By IDENTITY: a copied uniform would freeze at its first value, so the pick would read
  // last frame's draws, styles or slots while the layer draws this frame's.
  it('reads the drawn material’s uniforms by identity, those given it later too', () => {
    const drawn = new ShaderMaterial({
      vertexShader: 'void main() {}',
      fragmentShader: 'void main() {}',
      uniforms: { uGeoTileDraws: new Uniform(null) },
      defines: { GEO_TILE_DATA: '' },
    });
    const twin = new GeoTilePickingMaterial(drawn);
    expect(twin.uniforms.uGeoTileDraws).toBe(drawn.uniforms.uGeoTileDraws);
    drawn.uniforms.uGeoTileDepthPass = new Uniform(1);
    expect(twin.uniforms.uGeoTileDepthPass).toBe(
      drawn.uniforms.uGeoTileDepthPass,
    );
    expect(twin.defines).toMatchObject({
      GEO_TILE_DATA: '',
      GEO_TILE_PICK: '',
    });
    // Its emitter id its own: never written into the drawn material's.
    expect(twin.uniforms.emitterId).toBeDefined();
    expect(drawn.uniforms.emitterId).toBeUndefined();
  });
});
