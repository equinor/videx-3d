import { createCasingSectionGeometries } from '../src/components/Wellbores/Casings/casing-geometry';

// position(3) + normal(3) + tangent(3) + length + curve position + radius
const STRIDE = 12;

test('a casing section has a box around its outer wall, so an autoSize grid can fit it', () => {
  const attributesBuffer = new Float32Array(3 * STRIDE);
  [
    [0, 0, 0],
    [10, -100, 5],
    [40, -200, 5],
  ].forEach((position, i) => attributesBuffer.set(position, i * STRIDE));

  const { tubeGeometry, capsGeometry } = createCasingSectionGeometries(
    {
      type: 'Casing',
      radius: 2,
      innerRadius: 1,
      length: 200,
      top: 0,
      bottom: 1,
      attributesBuffer,
      segments: 3,
      boundingSphere: { center: [20, -100, 2.5], radius: 110 },
    },
    8,
  );

  for (const geometry of [tubeGeometry, capsGeometry]) {
    expect(geometry.boundingBox!.min.toArray()).toEqual([-2, -202, -2]);
    expect(geometry.boundingBox!.max.toArray()).toEqual([42, 2, 7]);
  }
});
