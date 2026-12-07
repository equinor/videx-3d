const nullHeight = -1000;
/**
 * Modified version of Mapbox Delatin library: https://github.com/mapbox/delatin
 * Copyright (c) 2019, Michael Fogleman, Vladimir Agafonkin
 */
export class Delatin {
  data: Float32Array;
  width: number;
  height: number;
  coords: number[] = []; // vertex coordinates (x, y)
  triangles: number[] = []; // mesh triangle indices
  nullValue: number;

  private _queue: number[] = [];
  private _queueIndices: number[] = [];
  private _errors: number[] = [];
  private _halfedges: number[] = [];
  private _candidates: number[] = [];
  private _invalidPoints: Set<number>;

  private _rms: number[] = [];
  private _pending: number[] = [];
  private _pendingLen: number = 0;
  private _rmsSum: number = 0;
  // The border locked (`lockBorder`): its points fixed, no pixel on it ever picked.
  private _lockedBorder = false;
  // The edges of the meshes `meshes` kept nested: never flipped, so each finer mesh only
  // subdivides the coarser's triangles.
  private _nested = new Set<number>();

  // --- Constrained Delaunay (CDT) state ---
  // Once the greedy refinement is done (see run) we enter a "constraint phase":
  // every existing triangle then lives in the error queue and the pending list is
  // empty, so newly created triangles must NOT be pushed to the pending list (the
  // error machinery is inactive from here on).
  private _constraintPhase = false;
  // explicit heights for inserted (non-grid) points, keyed by vertex index
  private _explicitHeights = new Map<number, number>();
  // locked (constraint) edges, keyed by _edgeKey(a, b); never flipped by _legalize
  private _constrained = new Set<number>();
  // scratch: vertex a constraint segment passes through (set by
  // `_collectCrossingEdges`), so `constrainEdge` can split there instead of the
  // brute fallback.
  private _lastSplit = -1;
  // For each vertex, one halfedge starting at it (`triangles[e] === vertex`), so
  // the triangles around a vertex can be reached without scanning the mesh. Kept
  // current by `_addTriangle`: every triangle it overwrites has all of its
  // vertices re-registered by the replacement triangles, so entries stay valid.
  // Reads still verify the entry and fall back to a scan if it ever goes stale.
  private _vertexEdge: number[] = [];
  // last triangle returned by `_locate`, used as the start of the next walk
  // (consecutive ring points are adjacent, so the walk is typically a few steps)
  private _locateHint = 0;

  /**
   * @param bounds `[x0, y0, x1, y1]` of the starting rectangle in grid coordinates
   *   (fractional allowed). Given, the mesh starts in the constraint phase and is
   *   built by inserting points only — a tile of a larger grid, so `data` is never
   *   read and `run` must not be called.
   */
  constructor(
    data: Float32Array,
    width: number,
    nullValue = -1,
    bounds?: [number, number, number, number],
  ) {
    this.data = data;
    this.width = width;
    this.height = this.data.length / width;

    this.nullValue = nullValue;
    this._invalidPoints = new Set();

    const [x0, y0, x1, y1] = bounds ?? [0, 0, this.width - 1, this.height - 1];
    const p0 = this._addPoint(x0, y0);
    const p1 = this._addPoint(x1, y0);
    const p2 = this._addPoint(x0, y1);
    const p3 = this._addPoint(x1, y1);

    // add initial two triangles
    const t0 = this._addTriangle(p3, p0, p2, -1, -1, -1);
    this._addTriangle(p0, p3, p1, t0, -1, -1);
    if (bounds) this._constraintPhase = true;
    else this._flush();
  }

  // refine the mesh until its maximum error gets below the given one
  run(maxError = 1) {
    while (this.getMaxError() > maxError) {
      this.refine();
    }
  }

  /**
   * Lock the grid's border before refining: points `segments` apart along each side (the
   * corners, and every `(width − 1) / segments` and `(height − 1) / segments` nodes), and no
   * other point on it. Grids meeting along a side with the same `segments` then meet at the
   * same points, and a grid half as wide along it at every other one of its own (a tile's
   * children, along their parent's side). `heightAt`, given, sets the border points' heights
   * (into a copy of the data): read by position, the same for every grid holding the point,
   * where each grid's own data may differ there. `inner`, over 1, seeds the inside too, at a
   * lattice dividing each side into that many parts: a mesh with few points of its own then
   * fans out from its border to them, not across the grid in slivers. Call once, right after the
   * constructor.
   */
  lockBorder(
    segments: number,
    heightAt?: (x: number, y: number) => number,
    inner = 0,
  ) {
    if (this._lockedBorder || this._constraintPhase || this.coords.length !== 8)
      throw new Error('Delatin.lockBorder: call it once, before anything else');
    const w = this.width - 1;
    const h = this.height - 1;
    if (
      !Number.isInteger(segments) ||
      segments < 1 ||
      w % segments ||
      h % segments ||
      (inner > 1 && (w % inner || h % inner))
    )
      throw new Error(
        `Delatin.lockBorder: ${segments} segments (or ${inner} parts inside) do not divide a ${this.width} × ${this.height} grid's sides`,
      );
    this._lockedBorder = true;
    const sx = w / segments;
    const sy = h / segments;
    const points: [number, number][] = [
      [0, 0],
      [w, 0],
      [0, h],
      [w, h],
    ];
    for (let k = 1; k < segments; k++)
      points.push([k * sx, 0], [k * sx, h], [0, k * sy], [w, k * sy]);
    if (heightAt) {
      this.data = this.data.slice();
      for (const [x, y] of points)
        this.data[this.width * y + x] = heightAt(x, y);
    }
    for (let j = 1; j < inner; j++)
      for (let i = 1; i < inner; i++)
        points.push([(i * w) / inner, (j * h) / inner]);
    for (const [x, y] of points) {
      const { t, vertex } = this._locate(x, y);
      if (vertex >= 0 || t < 0) continue;
      this._queueRemove(t);
      this._splitAt(this._addPoint(x, y), t);
    }
    // Every triangle measured again: the corners' heights may have changed.
    for (const t of this._queue) this._queueIndices[t] = -1;
    this._queue = [];
    this._errors = [];
    this._rmsSum = 0;
    this._pendingLen = 0;
    for (let t = 0; t < this.triangles.length / 3; t++)
      this._pending[this._pendingLen++] = t;
    this._flush();
  }

  /**
   * Refine to each of `errors` in turn (none larger than the one before) and keep the mesh at
   * each: its vertices' grid coordinates and its triangles, copied, and its largest error.
   * One grid's meshes for drawing it coarser the farther it is. `nested`: each mesh kept has its
   * edges locked, so the next only subdivides its triangles — a finer mesh with its vertices at
   * the coarser surface's heights draws that surface exactly, and one can turn into the other
   * with no step (at some more triangles for the same error).
   */
  meshes(
    errors: readonly number[],
    nested = false,
  ): { coords: Float64Array; triangles: Uint32Array; error: number }[] {
    const kept: {
      coords: Float64Array;
      triangles: Uint32Array;
      error: number;
    }[] = [];
    let last = Infinity;
    for (const maxError of errors) {
      if (maxError > last)
        throw new Error('Delatin.meshes: each error no larger than the last');
      last = maxError;
      this.run(maxError);
      kept.push({
        coords: Float64Array.from(this.coords),
        triangles: Uint32Array.from(this.triangles),
        error: this.getMaxError() ?? 0,
      });
      if (nested) {
        const t = this.triangles;
        for (let i = 0; i < t.length; i += 3) {
          this._nested.add(this._edgeKey(t[i], t[i + 1]));
          this._nested.add(this._edgeKey(t[i + 1], t[i + 2]));
          this._nested.add(this._edgeKey(t[i + 2], t[i]));
        }
      }
    }
    return kept;
  }

  // Removes triangles where one or more vertices contains a null value (nullValue)
  removeInvalidTriangles() {
    const validTriangles: number[] = [];
    for (let i = 0; i < this.triangles.length; i += 3) {
      const ai = this.triangles[i];
      const bi = this.triangles[i + 1];
      const ci = this.triangles[i + 2];

      if (
        !this._invalidPoints.has(ai) &&
        !this._invalidPoints.has(bi) &&
        !this._invalidPoints.has(ci)
      ) {
        validTriangles.push(
          this.triangles[i],
          this.triangles[i + 1],
          this.triangles[i + 2],
        );
      }
    }

    // const faces = []
    // for (let i = 0; i < validTriangles.length; i +=3 ) {
    //   const index = validTriangles[i]
    //   const x = this.coords[index * 2]
    //   const y = this.coords[index * 2 + 1]

    //   const face = {
    //     indices: [index, validTriangles[i + 1], validTriangles[i + 2]],
    //     order: [x, y],
    //   }
    //   faces.push(face)
    // }

    // faces.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1])
    // console.log(faces)
    // const sortedIndices: number[] = []
    // faces.forEach(face => {
    //   sortedIndices.push(...face.indices)
    // })
    // this.triangles = sortedIndices

    this.triangles = validTriangles;
  }

  // refine the mesh with a single point
  refine() {
    this._step();
    this._flush();
  }

  // max error of the current mesh
  getMaxError() {
    return this._errors[0];
  }

  // root-mean-square deviation of the current mesh
  getRMSD() {
    return this._rmsSum > 0
      ? Math.sqrt(this._rmsSum / (this.width * this.height))
      : 0;
  }

  // height value at a given position
  heightAt(x: number, y: number) {
    const h = this.data[this.width * y + x];
    return h === this.nullValue ? nullHeight : h;
  }

  // rasterize a triangle, find its max error, and queue it for processing
  private _findCandidate(
    p0x: number,
    p0y: number,
    p1x: number,
    p1y: number,
    p2x: number,
    p2y: number,
    t: number,
  ) {
    // triangle bounding box
    const minX = Math.min(p0x, p1x, p2x);
    const minY = Math.min(p0y, p1y, p2y);
    const maxX = Math.max(p0x, p1x, p2x);
    const maxY = Math.max(p0y, p1y, p2y);

    // forward differencing variables
    let w00 = orient(p1x, p1y, p2x, p2y, minX, minY);
    let w01 = orient(p2x, p2y, p0x, p0y, minX, minY);
    let w02 = orient(p0x, p0y, p1x, p1y, minX, minY);
    const a01 = p1y - p0y;
    const b01 = p0x - p1x;
    const a12 = p2y - p1y;
    const b12 = p1x - p2x;
    const a20 = p0y - p2y;
    const b20 = p2x - p0x;

    // pre-multiplied z values at vertices
    const a = orient(p0x, p0y, p1x, p1y, p2x, p2y);
    const z0 = this.heightAt(p0x, p0y) / a;
    const z1 = this.heightAt(p1x, p1y) / a;
    const z2 = this.heightAt(p2x, p2y) / a;

    // iterate over pixels in bounding box
    let maxError = 0;
    let mx = 0;
    let my = 0;
    let rms = 0;
    for (let y = minY; y <= maxY; y++) {
      // compute starting offset
      let dx = 0;
      if (w00 < 0 && a12 !== 0) {
        dx = Math.max(dx, Math.floor(-w00 / a12));
      }
      if (w01 < 0 && a20 !== 0) {
        dx = Math.max(dx, Math.floor(-w01 / a20));
      }
      if (w02 < 0 && a01 !== 0) {
        dx = Math.max(dx, Math.floor(-w02 / a01));
      }

      let w0 = w00 + a12 * dx;
      let w1 = w01 + a20 * dx;
      let w2 = w02 + a01 * dx;

      let wasInside = false;

      for (let x = minX + dx; x <= maxX; x++) {
        // check if inside triangle
        if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
          wasInside = true;

          // Skip no-data pixels: their sentinel height (nullHeight) would create a
          // huge artificial error and force the greedy refinement to insert a vertex
          // at essentially every hole node — a massive, slow mesh on holey grids.
          // Holes are handled by the fill (positions) / constraint-cut phase instead,
          // so the refinement should follow only valid data.
          const raw = this.data[this.width * y + x];
          if (
            raw !== this.nullValue &&
            !(
              this._lockedBorder &&
              (x === 0 ||
                y === 0 ||
                x === this.width - 1 ||
                y === this.height - 1)
            )
          ) {
            // compute z using barycentric coordinates
            const z = z0 * w0 + z1 * w1 + z2 * w2;
            const dz = Math.abs(z - raw);
            rms += dz * dz;
            if (dz > maxError) {
              maxError = dz;
              mx = x;
              my = y;
            }
          }
        } else if (wasInside) {
          break;
        }

        w0 += a12;
        w1 += a20;
        w2 += a01;
      }

      w00 += b12;
      w01 += b20;
      w02 += b01;
    }

    if (
      (mx === p0x && my === p0y) ||
      (mx === p1x && my === p1y) ||
      (mx === p2x && my === p2y)
    ) {
      maxError = 0;
    }

    // update triangle metadata
    this._candidates[2 * t] = mx;
    this._candidates[2 * t + 1] = my;
    this._rms[t] = rms;

    // add triangle to priority queue
    this._queuePush(t, maxError, rms);
  }

  // process the next triangle in the queue, splitting it with a new point
  private _step() {
    // pop triangle with highest error from priority queue
    const t = this._queuePop();

    const px = this._candidates[2 * t];
    const py = this._candidates[2 * t + 1];

    const pn = this._addPoint(px, py);

    this._splitAt(pn, t);
  }

  // split triangle `t` at the already-added point `pn`, which must lie inside `t`
  // or on one of its edges. Reused by the greedy step and by point insertion.
  private _splitAt(pn: number, t: number) {
    const e0 = t * 3 + 0;
    const e1 = t * 3 + 1;
    const e2 = t * 3 + 2;

    const p0 = this.triangles[e0];
    const p1 = this.triangles[e1];
    const p2 = this.triangles[e2];

    const ax = this.coords[2 * p0];
    const ay = this.coords[2 * p0 + 1];
    const bx = this.coords[2 * p1];
    const by = this.coords[2 * p1 + 1];
    const cx = this.coords[2 * p2];
    const cy = this.coords[2 * p2 + 1];
    const px = this.coords[2 * pn];
    const py = this.coords[2 * pn + 1];

    if (orient(ax, ay, bx, by, px, py) === 0) {
      this._handleCollinear(pn, e0);
    } else if (orient(bx, by, cx, cy, px, py) === 0) {
      this._handleCollinear(pn, e1);
    } else if (orient(cx, cy, ax, ay, px, py) === 0) {
      this._handleCollinear(pn, e2);
    } else {
      const h0 = this._halfedges[e0];
      const h1 = this._halfedges[e1];
      const h2 = this._halfedges[e2];

      const t0 = this._addTriangle(p0, p1, pn, h0, -1, -1, e0);
      const t1 = this._addTriangle(p1, p2, pn, h1, -1, t0 + 1);
      const t2 = this._addTriangle(p2, p0, pn, h2, t0 + 2, t1 + 1);

      this._legalize(t0);
      this._legalize(t1);
      this._legalize(t2);
    }
  }

  private _addPoint(x: number, y: number) {
    const i = this.coords.length >> 1;
    this.coords.push(x, y);
    if (this.heightAt(x, y) === nullHeight) {
      this._invalidPoints.add(i);
    }
    return i;
  }

  private _addTriangle(
    a: number,
    b: number,
    c: number,
    ab: number,
    bc: number,
    ca: number,
    e = this.triangles.length,
  ) {
    const t = e / 3; // new triangle index

    // add triangle vertices
    this.triangles[e + 0] = a;
    this.triangles[e + 1] = b;
    this.triangles[e + 2] = c;

    // keep the vertex -> halfedge index current
    this._vertexEdge[a] = e + 0;
    this._vertexEdge[b] = e + 1;
    this._vertexEdge[c] = e + 2;

    // add triangle halfedges
    this._halfedges[e + 0] = ab;
    this._halfedges[e + 1] = bc;
    this._halfedges[e + 2] = ca;

    // link neighboring halfedges
    if (ab >= 0) {
      this._halfedges[ab] = e + 0;
    }
    if (bc >= 0) {
      this._halfedges[bc] = e + 1;
    }
    if (ca >= 0) {
      this._halfedges[ca] = e + 2;
    }

    // init triangle metadata
    this._candidates[2 * t + 0] = 0;
    this._candidates[2 * t + 1] = 0;
    this._queueIndices[t] = -1;
    this._rms[t] = 0;

    // add triangle to pending queue for later rasterization (skipped during the
    // constraint phase, where the error machinery is inactive)
    if (!this._constraintPhase) {
      this._pending[this._pendingLen++] = t;
    }

    // return first halfedge index
    return e;
  }

  private _flush() {
    const coords = this.coords;
    for (let i = 0; i < this._pendingLen; i++) {
      const t = this._pending[i];
      // rasterize triangle to find maximum pixel error
      const a = 2 * this.triangles[t * 3 + 0];
      const b = 2 * this.triangles[t * 3 + 1];
      const c = 2 * this.triangles[t * 3 + 2];
      this._findCandidate(
        coords[a],
        coords[a + 1],
        coords[b],
        coords[b + 1],
        coords[c],
        coords[c + 1],
        t,
      );
    }
    this._pendingLen = 0;
  }

  private _legalize(a: number) {
    // if the pair of triangles doesn't satisfy the Delaunay condition
    // (p1 is inside the circumcircle of [p0, pl, pr]), flip them,
    // then do the same check/flip recursively for the new pair of triangles
    //
    //           pl                    pl
    //          /||\                  /  \
    //       al/ || \bl            al/    \a
    //        /  ||  \              /      \
    //       /  a||b  \    flip    /___ar___\
    //     p0\   ||   /p1   =>   p0\---bl---/p1
    //        \  ||  /              \      /
    //       ar\ || /br             b\    /br
    //          \||/                  \  /
    //           pr                    pr

    const b = this._halfedges[a];

    if (b < 0) {
      return;
    }

    const a0 = a - (a % 3);
    const b0 = b - (b % 3);
    const al = a0 + ((a + 1) % 3);
    const ar = a0 + ((a + 2) % 3);
    const bl = b0 + ((b + 2) % 3);
    const br = b0 + ((b + 1) % 3);
    const p0 = this.triangles[ar];
    const pr = this.triangles[a];
    const pl = this.triangles[al];
    const p1 = this.triangles[bl];
    const coords = this.coords;

    // never flip a locked constraint edge, nor an edge of a mesh kept nested
    if (
      this._isConstrained(pr, pl) ||
      (this._nested.size > 0 && this._nested.has(this._edgeKey(pr, pl)))
    ) {
      return;
    }

    if (
      !inCircle(
        coords[2 * p0],
        coords[2 * p0 + 1],
        coords[2 * pr],
        coords[2 * pr + 1],
        coords[2 * pl],
        coords[2 * pl + 1],
        coords[2 * p1],
        coords[2 * p1 + 1],
      )
    ) {
      return;
    }

    const hal = this._halfedges[al];
    const har = this._halfedges[ar];
    const hbl = this._halfedges[bl];
    const hbr = this._halfedges[br];

    this._queueRemove(a0 / 3);
    this._queueRemove(b0 / 3);

    const t0 = this._addTriangle(p0, p1, pl, -1, hbl, hal, a0);
    const t1 = this._addTriangle(p1, p0, pr, t0, har, hbr, b0);

    this._legalize(t0 + 1);
    this._legalize(t1 + 2);
  }

  private _handleCollinear(pn: number, a: number) {
    const a0 = a - (a % 3);
    const al = a0 + ((a + 1) % 3);
    const ar = a0 + ((a + 2) % 3);
    const p0 = this.triangles[ar];
    const pr = this.triangles[a];
    const pl = this.triangles[al];
    const hal = this._halfedges[al];
    const har = this._halfedges[ar];
    // An edge of a mesh kept nested (`meshes`): its halves stay kept.
    if (this._nested.size > 0 && this._nested.has(this._edgeKey(pr, pl))) {
      this._nested.add(this._edgeKey(pr, pn));
      this._nested.add(this._edgeKey(pn, pl));
    }

    const b = this._halfedges[a];

    if (b < 0) {
      const t0 = this._addTriangle(pn, p0, pr, -1, har, -1, a0);
      const t1 = this._addTriangle(p0, pn, pl, t0, -1, hal);
      this._legalize(t0 + 1);
      this._legalize(t1 + 2);
      return;
    }

    const b0 = b - (b % 3);
    const bl = b0 + ((b + 2) % 3);
    const br = b0 + ((b + 1) % 3);
    const p1 = this.triangles[bl];
    const hbl = this._halfedges[bl];
    const hbr = this._halfedges[br];

    this._queueRemove(b0 / 3);

    const t0 = this._addTriangle(p0, pr, pn, har, -1, -1, a0);
    const t1 = this._addTriangle(pr, p1, pn, hbr, -1, t0 + 1, b0);
    const t2 = this._addTriangle(p1, pl, pn, hbl, -1, t1 + 1);
    const t3 = this._addTriangle(pl, p0, pn, hal, t0 + 2, t2 + 1);

    this._legalize(t0);
    this._legalize(t1);
    this._legalize(t2);
    this._legalize(t3);
  }

  // ---------------------------------------------------------------------------
  // Constrained Delaunay (CDT) support
  // ---------------------------------------------------------------------------

  /**
   * Enter the constraint phase. Call after `run(maxError)` and before inserting
   * arbitrary points / enforcing constraint edges.
   */
  beginConstraints() {
    this._constraintPhase = true;
  }

  /**
   * Constraint edges that could not be enforced. Non-zero means two constraint
   * edges crossed without a vertex at the crossing, so a boundary does NOT follow
   * mesh edges — node the input (see `nodeGridRings`) rather than ignoring it.
   */
  constraintFailures = 0;

  private _edgeKey(a: number, b: number) {
    // vertex counts stay well below 2^25, so this stays within Number precision
    return a < b ? a * 33554432 + b : b * 33554432 + a;
  }

  private _isConstrained(a: number, b: number) {
    if (this._constrained.size === 0) return false;
    return this._constrained.has(this._edgeKey(a, b));
  }

  private _lockEdge(a: number, b: number) {
    this._constrained.add(this._edgeKey(a, b));
  }

  /** Whether vertex `i` has an explicit (inserted) height rather than a grid one. */
  isExplicit(i: number) {
    return this._explicitHeights.has(i);
  }

  /**
   * Height of vertex `i`, honoring explicit heights set for inserted points and
   * falling back to the grid sample otherwise.
   */
  vertexHeight(i: number) {
    const h = this._explicitHeights.get(i);
    if (h !== undefined) return h;
    return this.heightAt(this.coords[2 * i], this.coords[2 * i + 1]);
  }

  private _addConstraintPoint(x: number, y: number, height: number) {
    const i = this.coords.length >> 1;
    this.coords.push(x, y);
    this._explicitHeights.set(i, height);
    return i;
  }

  // Whether triangle `t` contains (x, y). Triangles are CCW, so a point is inside
  // when it is left-of (>= 0) all three directed edges.
  private _contains(t: number, x: number, y: number) {
    const tris = this.triangles;
    const coords = this.coords;
    const e = t * 3;
    const a = tris[e];
    const b = tris[e + 1];
    const c = tris[e + 2];
    return (
      orient(
        coords[2 * a],
        coords[2 * a + 1],
        coords[2 * b],
        coords[2 * b + 1],
        x,
        y,
      ) >= 0 &&
      orient(
        coords[2 * b],
        coords[2 * b + 1],
        coords[2 * c],
        coords[2 * c + 1],
        x,
        y,
      ) >= 0 &&
      orient(
        coords[2 * c],
        coords[2 * c + 1],
        coords[2 * a],
        coords[2 * a + 1],
        x,
        y,
      ) >= 0
    );
  }

  // Walk from the hint triangle toward (x, y), stepping across whichever edge the
  // point lies right of (a visibility walk). The triangulated domain is the convex
  // grid rectangle, so a right-of edge with no neighbour means the point is outside
  // it. Returns the containing triangle, or -1 when the walk cannot resolve it.
  private _locateWalk(x: number, y: number, startT: number): number {
    const tris = this.triangles;
    const coords = this.coords;
    let t = startT;
    if (t < 0 || t * 3 >= tris.length) t = 0;
    const maxSteps = 4 * Math.sqrt(tris.length / 3 + 1) + 64;
    for (let step = 0; step < maxSteps; step++) {
      const e0 = t * 3;
      let next = -1;
      let outside = false;
      // Rotate the edge probed first so the walk cannot cycle between two
      // triangles when the point sits on/near a shared edge.
      const offset = step % 3;
      for (let i = 0; i < 3; i++) {
        const k = (i + offset) % 3;
        const e = e0 + k;
        const a = tris[e];
        const b = tris[e0 + ((k + 1) % 3)];
        if (
          orient(
            coords[2 * a],
            coords[2 * a + 1],
            coords[2 * b],
            coords[2 * b + 1],
            x,
            y,
          ) >= 0
        ) {
          continue;
        }
        const o = this._halfedges[e];
        if (o < 0) {
          outside = true;
          continue;
        }
        next = (o - (o % 3)) / 3;
        break;
      }
      if (next < 0) return outside ? -1 : t;
      t = next;
    }
    return -1;
  }

  // Locate the triangle containing (x, y) via linear scan (fallback).
  private _locateScan(x: number, y: number): number {
    const count = this.triangles.length / 3;
    for (let t = 0; t < count; t++) {
      if (this._contains(t, x, y)) return t;
    }
    return -1;
  }

  // Locate the triangle containing (x, y). Returns the containing triangle index
  // and, if the point coincides with one of its vertices, that vertex index (so
  // the caller can skip insertion).
  private _locate(x: number, y: number): { t: number; vertex: number } {
    let t = this._locateWalk(x, y, this._locateHint);
    if (t < 0) t = this._locateScan(x, y);
    if (t < 0) return { t: -1, vertex: -1 };
    this._locateHint = t;

    const tris = this.triangles;
    const coords = this.coords;
    const e = t * 3;
    for (let i = 0; i < 3; i++) {
      const p = tris[e + i];
      if (
        Math.abs(x - coords[2 * p]) < 1e-9 &&
        Math.abs(y - coords[2 * p + 1]) < 1e-9
      ) {
        return { t, vertex: p };
      }
    }
    return { t, vertex: -1 };
  }

  // A halfedge starting at vertex `v` (`triangles[e] === v`), or -1. Uses the
  // maintained index, verifying it and falling back to a scan if it is stale.
  private _vertexHalfedge(v: number) {
    const tris = this.triangles;
    const e = this._vertexEdge[v];
    if (e !== undefined && e >= 0 && e < tris.length && tris[e] === v) return e;
    for (let i = 0; i < tris.length; i++) {
      if (tris[i] === v) {
        this._vertexEdge[v] = i;
        return i;
      }
    }
    return -1;
  }

  // Halfedges starting at vertex `v`, one per incident triangle. Rotates around
  // `v` (both ways when `v` sits on the mesh boundary) instead of scanning.
  private _outgoingHalfedges(v: number): number[] {
    const start = this._vertexHalfedge(v);
    if (start < 0) return [];
    const hs = this._halfedges;

    // rotate backwards to the first incident triangle (boundary vertices)
    let first = start;
    for (let i = 0; i < 1e6; i++) {
      const o = hs[prevEdge(first)];
      if (o < 0) break;
      if (o === start) break;
      first = o;
      if (first === start) break;
    }

    const out: number[] = [];
    let e = first;
    for (let i = 0; i < 1e6; i++) {
      out.push(e);
      const o = hs[e];
      if (o < 0) break;
      const n = nextEdge(o);
      if (n === first) break;
      e = n;
    }
    return out;
  }

  /**
   * Insert an arbitrary point with an explicit height, returning its vertex index
   * (or the index of a coincident existing vertex). Requires the constraint phase.
   */
  insertPoint(x: number, y: number, height: number) {
    const loc = this._locate(x, y);
    if (loc.vertex >= 0) return loc.vertex;
    if (loc.t < 0) return -1;
    const pn = this._addConstraintPoint(x, y, height);
    this._splitAt(pn, loc.t);
    return pn;
  }

  // Find a halfedge belonging to the undirected edge (u, v), or -1 if absent.
  private _findEdge(u: number, v: number) {
    const tris = this.triangles;
    for (const e of this._outgoingHalfedges(u)) {
      if (tris[nextEdge(e)] === v) return e;
      // the other edge of this triangle at `u`, covering the far side of a fan
      // that ends on the mesh boundary
      const pe = prevEdge(e);
      if (tris[pe] === v) return pe;
    }
    return -1;
  }

  // Unconditional (non-Delaunay) flip of the edge at halfedge `a`.
  private _flip(a: number) {
    const b = this._halfedges[a];
    if (b < 0) return;

    const a0 = a - (a % 3);
    const b0 = b - (b % 3);
    const al = a0 + ((a + 1) % 3);
    const ar = a0 + ((a + 2) % 3);
    const bl = b0 + ((b + 2) % 3);
    const br = b0 + ((b + 1) % 3);

    const p0 = this.triangles[ar];
    const pr = this.triangles[a];
    const pl = this.triangles[al];
    const p1 = this.triangles[bl];

    const hal = this._halfedges[al];
    const har = this._halfedges[ar];
    const hbl = this._halfedges[bl];
    const hbr = this._halfedges[br];

    this._queueRemove(a0 / 3);
    this._queueRemove(b0 / 3);

    const t0 = this._addTriangle(p0, p1, pl, -1, hbl, hal, a0);
    this._addTriangle(p1, p0, pr, t0, har, hbr, b0);
  }

  /**
   * Enforce the constraint edge (u, v): flip the edges the segment crosses until
   * (u, v) is itself an edge, then lock it so `_legalize` never flips it.
   *
   * Walks from `u` once to collect the edges the segment actually crosses, then
   * resolves that set incrementally (Sloan / Anglada edge insertion): take a
   * crossing edge, flip it when its quad is convex, and keep the new diagonal only
   * if it still crosses the segment; a non-convex quad is retried later. The walk
   * is NOT repeated per flip, so the cost stays proportional to the number of
   * crossings — re-walking made a constraint through a dense cluster of slivers
   * (e.g. along a step in the grid) cost O(crossings^2) or worse.
   *
   * Crossings are held as VERTEX PAIRS rather than halfedge indices: a flip
   * rewrites the two triangle slots it touches, which would invalidate any stored
   * halfedge index into them.
   *
   * The rare degenerate case the walk can't resolve (segment through a vertex, a
   * boundary, or a crossing constraint) splits at that vertex or falls back to the
   * brute scan.
   *
   * Those flips are forced, so the edges they leave are restored to Delaunay once
   * the constraint stands (see `_restoreDelaunay`).
   */
  constrainEdge(u: number, v: number) {
    if (u === v || u < 0 || v < 0) return;
    this._constrainEdgeImpl(u, v, 0);
  }

  private _constrainEdgeImpl(u: number, v: number, depth: number) {
    if (u === v || u < 0 || v < 0) return;
    const coords = this.coords;
    const tris = this.triangles;

    this._lastSplit = -1;
    const crossings = this._collectCrossingEdges(u, v);
    if (crossings === null) {
      // The segment runs through an intermediate vertex — enforce the two halves.
      if (this._lastSplit >= 0 && depth < 96) {
        const w = this._lastSplit;
        this._constrainEdgeImpl(u, w, depth + 1);
        this._constrainEdgeImpl(w, v, depth + 1);
        return;
      }
      this._constrainEdgeBrute(u, v);
      return;
    }
    if (crossings.length === 0) {
      this._lockEdge(u, v);
      return;
    }

    const ux = coords[2 * u];
    const uy = coords[2 * u + 1];
    const vx = coords[2 * v];
    const vy = coords[2 * v + 1];

    // Flat list of vertex pairs, consumed with a head pointer (retries are pushed
    // to the back, so this is a FIFO queue without shifting).
    const queue: number[] = [];
    for (const he of crossings) queue.push(tris[he], tris[nextEdge(he)]);

    let head = 0;
    let guard = 0;
    // Sloan resolves the set in O(crossings) flips; the bound only has to stop a
    // pathological retry cycle, and every iteration here is O(1).
    const maxIter = crossings.length * crossings.length + 64;
    // The diagonals the flips create, as vertex pairs.
    const created: number[] = [];

    while (head < queue.length) {
      if (++guard > maxIter) {
        this._constrainEdgeBrute(u, v, created);
        return;
      }
      const a = queue[head];
      const b = queue[head + 1];
      head += 2;
      // The constraint itself is never a crossing.
      if ((a === u && b === v) || (a === v && b === u)) continue;
      const he = this._findEdge(a, b);
      if (he < 0) continue; // already flipped away
      const o = this._halfedges[he];
      if (o < 0) {
        this._constrainEdgeBrute(u, v, created); // boundary edge — not ours to flip
        return;
      }
      // ⚠️ A CROSSING CONSTRAINT cannot be flipped away, and no sequence of flips
      // can create (u, v) while it stands: the two segments genuinely cross, so
      // both can only exist with a vertex at the crossing. Scanning for one is
      // wasted work (O(edges) per flip on a large mesh), so give up here.
      if (this._isConstrained(a, b)) {
        this.constraintFailures++;
        this._restoreDelaunay(created);
        return;
      }

      const p0 = tris[prevEdge(he)];
      const p1 = tris[prevEdge(o)];
      const p0x = coords[2 * p0];
      const p0y = coords[2 * p0 + 1];
      const p1x = coords[2 * p1];
      const p1y = coords[2 * p1 + 1];
      // Convex quad iff the new diagonal (p0, p1) properly crosses the old one.
      if (
        !segmentsIntersect(
          p0x,
          p0y,
          p1x,
          p1y,
          coords[2 * a],
          coords[2 * a + 1],
          coords[2 * b],
          coords[2 * b + 1],
        )
      ) {
        queue.push(a, b); // retry once its neighbours have moved
        continue;
      }

      this._flip(he);
      created.push(p0, p1);
      // Keep the new diagonal in play only while it still blocks the segment.
      if (segmentsIntersect(ux, uy, vx, vy, p0x, p0y, p1x, p1y)) {
        queue.push(p0, p1);
      }
    }

    if (this._findEdge(u, v) < 0) {
      this._constrainEdgeBrute(u, v, created);
      return;
    }
    this._lockEdge(u, v);
    this._restoreDelaunay(created);
  }

  // Whether vertex `w` lies (near-collinearly) strictly between `u` and `v`.
  private _onSegment(u: number, v: number, w: number): boolean {
    if (w === u || w === v) return false;
    const c = this.coords;
    const ax = c[2 * u];
    const ay = c[2 * u + 1];
    const bx = c[2 * v];
    const by = c[2 * v + 1];
    const wx = c[2 * w];
    const wy = c[2 * w + 1];
    const len2 = (bx - ax) * (bx - ax) + (by - ay) * (by - ay);
    if (len2 === 0) return false;
    // strictly between by projection onto (u, v)
    const dot = (wx - ax) * (bx - ax) + (wy - ay) * (by - ay);
    if (dot <= 1e-9 || dot >= len2 - 1e-9) return false;
    // near-collinear: perpendicular distance small relative to the segment length
    const cross = (bx - ax) * (wy - ay) - (by - ay) * (wx - ax);
    return cross * cross <= 1e-4 * len2;
  }

  // Walk from `u` toward `v`, returning the halfedges of the edges the segment
  // properly crosses (in order). Returns an empty array when (u, v) is already an
  // edge, or null when the walk cannot resolve it. In the null case, when the
  // segment passes through an intermediate vertex, `_lastSplit` is set to it so the
  // caller can split the constraint there rather than fall back to the brute scan.
  private _collectCrossingEdges(u: number, v: number): number[] | null {
    const tris = this.triangles;
    const hs = this._halfedges;
    const coords = this.coords;
    const ux = coords[2 * u];
    const uy = coords[2 * u + 1];
    const vx = coords[2 * v];
    const vy = coords[2 * v + 1];
    const crosses = (p: number, q: number) =>
      segmentsIntersect(
        ux,
        uy,
        vx,
        vy,
        coords[2 * p],
        coords[2 * p + 1],
        coords[2 * q],
        coords[2 * q + 1],
      );

    // Starting triangle: the one incident to `u` that the segment leaves through.
    let start = -1;
    let startSplit = -1;
    for (const e of this._outgoingHalfedges(u)) {
      const oe = nextEdge(e); // the edge opposite `u`
      const b = tris[oe];
      const c = tris[nextEdge(oe)];
      if (b === v || c === v) return []; // (u, v) already an edge
      if (crosses(b, c)) {
        start = oe;
        break;
      }
      // A neighbour of `u` sitting on the segment is a candidate split point.
      if (startSplit < 0 && this._onSegment(u, v, b)) startSplit = b;
      if (startSplit < 0 && this._onSegment(u, v, c)) startSplit = c;
    }
    if (start < 0) {
      this._lastSplit = startSplit;
      return null;
    }

    const crossings = [start];
    let oe = start;
    const maxSteps = tris.length;
    for (let step = 0; step <= maxSteps; step++) {
      const tw = hs[oe];
      if (tw < 0) return null; // boundary before reaching `v`
      const apex = tris[prevEdge(tw)];
      if (apex === v) return crossings;
      const b = tris[nextEdge(tw)]; // shared-edge endpoints on the far triangle
      const c = tris[tw];
      if (crosses(b, apex)) {
        oe = nextEdge(tw);
      } else if (crosses(apex, c)) {
        oe = prevEdge(tw);
      } else {
        // Segment exits through the apex vertex — split the constraint there.
        if (this._onSegment(u, v, apex)) this._lastSplit = apex;
        return null;
      }
      crossings.push(oe);
    }
    return null;
  }

  // Brute constraint enforcement: scan-and-flip across the whole mesh (O(E) per
  // flip). Kept as a robust fallback for the degenerate cases the walk declines.
  // `created` carries the diagonals earlier flips made for the same constraint.
  private _constrainEdgeBrute(u: number, v: number, created: number[] = []) {
    if (this._findEdge(u, v) >= 0) {
      this._lockEdge(u, v);
      this._restoreDelaunay(created);
      return;
    }
    const coords = this.coords;
    const ux = coords[2 * u];
    const uy = coords[2 * u + 1];
    const vx = coords[2 * v];
    const vy = coords[2 * v + 1];

    let guard = 0;
    const maxIter = this.triangles.length * 3 + 16;
    while (this._findEdge(u, v) < 0) {
      if (++guard > maxIter) break;
      let flipped = false;
      const hs = this._halfedges;
      for (let e = 0; e < hs.length; e++) {
        const o = hs[e];
        if (o < 0 || o < e) continue; // each undirected interior edge once
        const pr = this.triangles[e];
        const pl = this.triangles[nextEdge(e)];
        if (pr === u || pr === v || pl === u || pl === v) continue;
        if (this._isConstrained(pr, pl)) continue;
        // does edge (pr, pl) properly cross the segment (u, v)?
        if (
          !segmentsIntersect(
            ux,
            uy,
            vx,
            vy,
            coords[2 * pr],
            coords[2 * pr + 1],
            coords[2 * pl],
            coords[2 * pl + 1],
          )
        )
          continue;
        // only flip convex quads (new diagonal (p0, p1) must cross the old one)
        const a0 = e - (e % 3);
        const b0 = o - (o % 3);
        const p0 = this.triangles[a0 + ((e + 2) % 3)];
        const p1 = this.triangles[b0 + ((o + 2) % 3)];
        if (
          !segmentsIntersect(
            coords[2 * p0],
            coords[2 * p0 + 1],
            coords[2 * p1],
            coords[2 * p1 + 1],
            coords[2 * pr],
            coords[2 * pr + 1],
            coords[2 * pl],
            coords[2 * pl + 1],
          )
        )
          continue;
        this._flip(e);
        created.push(p0, p1);
        flipped = true;
        break;
      }
      if (!flipped) break; // no convex crossing edge available
    }
    // Locking an edge that was never created would claim a boundary follows mesh
    // edges when it does not.
    if (this._findEdge(u, v) >= 0) this._lockEdge(u, v);
    else this.constraintFailures++;
    this._restoreDelaunay(created);
  }

  /**
   * Lawson flips from the edges in `pairs` (vertex pairs) until every one reached
   * is Delaunay or locked — the last step of Sloan's constraint insertion. The
   * forced flips that bring a constraint in leave arbitrary diagonals behind,
   * which `_legalize` never revisits: it only checks edges facing a new point.
   */
  private _restoreDelaunay(pairs: number[]) {
    const tris = this.triangles;
    const coords = this.coords;
    // Lawson converges; the bound only stops a cycle among near-cocircular points.
    const maxIter = 64 * pairs.length + 1024;
    for (let head = 0, guard = 0; head < pairs.length; head += 2) {
      if (++guard > maxIter) return;
      const a = pairs[head];
      const b = pairs[head + 1];
      if (this._isConstrained(a, b)) continue;
      const he = this._findEdge(a, b);
      if (he < 0) continue;
      const o = this._halfedges[he];
      if (o < 0) continue;
      const pr = tris[he];
      const pl = tris[nextEdge(he)];
      const p0 = tris[prevEdge(he)];
      const p1 = tris[prevEdge(o)];
      if (
        !inCircle(
          coords[2 * p0],
          coords[2 * p0 + 1],
          coords[2 * pr],
          coords[2 * pr + 1],
          coords[2 * pl],
          coords[2 * pl + 1],
          coords[2 * p1],
          coords[2 * p1 + 1],
        )
      ) {
        continue;
      }
      // Near-collinear points can pass the circle test on a non-convex quad.
      if (
        !segmentsIntersect(
          coords[2 * p0],
          coords[2 * p0 + 1],
          coords[2 * p1],
          coords[2 * p1 + 1],
          coords[2 * pr],
          coords[2 * pr + 1],
          coords[2 * pl],
          coords[2 * pl + 1],
        )
      ) {
        continue;
      }
      this._flip(he);
      pairs.push(p0, pr, pr, p1, p1, pl, pl, p0);
    }
  }

  /**
   * Remove triangles whose centroid fails the `isInside` predicate (in grid
   * coordinates). Used to trim the triangulation to the constraint polygon,
   * including holes (predicate = inside outer ring minus holes).
   */
  removeExteriorTriangles(isInside: (x: number, y: number) => boolean) {
    const tris = this.triangles;
    const coords = this.coords;
    const kept: number[] = [];
    for (let e = 0; e < tris.length; e += 3) {
      const a = tris[e];
      const b = tris[e + 1];
      const c = tris[e + 2];
      const cx = (coords[2 * a] + coords[2 * b] + coords[2 * c]) / 3;
      const cy =
        (coords[2 * a + 1] + coords[2 * b + 1] + coords[2 * c + 1]) / 3;
      if (isInside(cx, cy)) kept.push(a, b, c);
    }
    this.triangles = kept;
  }

  // priority queue methods
  private _queuePush(t: number, error: number, rms: number) {
    const i = this._queue.length;
    this._queueIndices[t] = i;
    this._queue.push(t);
    this._errors.push(error);
    this._rmsSum += rms;
    this._queueUp(i);
  }

  private _queuePop() {
    const n = this._queue.length - 1;
    this._queueSwap(0, n);
    this._queueDown(0, n);
    return this._queuePopBack();
  }

  private _queuePopBack() {
    const t = this._queue.pop()!;
    this._errors.pop();
    this._rmsSum -= this._rms[t];
    this._queueIndices[t] = -1;
    return t;
  }

  private _queueRemove(t: number) {
    const i = this._queueIndices[t];
    if (i < 0) {
      // During the constraint phase, triangles created after the greedy pass are
      // neither queued nor pending, so there is nothing to remove.
      if (this._constraintPhase) {
        return;
      }
      const it = this._pending.indexOf(t);
      if (it !== -1) {
        this._pending[it] = this._pending[--this._pendingLen];
      } else {
        throw new Error('Broken triangulation (something went wrong).');
      }
      return;
    }
    const n = this._queue.length - 1;
    if (n !== i) {
      this._queueSwap(i, n);
      if (!this._queueDown(i, n)) {
        this._queueUp(i);
      }
    }
    this._queuePopBack();
  }

  private _queueLess(i: number, j: number) {
    return this._errors[i] > this._errors[j];
  }

  private _queueSwap(i: number, j: number) {
    const pi = this._queue[i];
    const pj = this._queue[j];
    this._queue[i] = pj;
    this._queue[j] = pi;
    this._queueIndices[pi] = j;
    this._queueIndices[pj] = i;
    const e = this._errors[i];
    this._errors[i] = this._errors[j];
    this._errors[j] = e;
  }

  private _queueUp(j0: number) {
    let j = j0;
    while (true) {
      const i = (j - 1) >> 1;
      if (i === j || !this._queueLess(j, i)) {
        break;
      }
      this._queueSwap(i, j);
      j = i;
    }
  }

  private _queueDown(i0: number, n: number) {
    let i = i0;
    while (true) {
      const j1 = 2 * i + 1;
      if (j1 >= n || j1 < 0) {
        break;
      }
      const j2 = j1 + 1;
      let j = j1;
      if (j2 < n && this._queueLess(j2, j1)) {
        j = j2;
      }
      if (!this._queueLess(j, i)) {
        break;
      }
      this._queueSwap(i, j);
      i = j;
    }
    return i > i0;
  }
}

function orient(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
) {
  return (bx - cx) * (ay - cy) - (by - cy) * (ax - cx);
}

// next halfedge within a triangle (edges are stored in groups of three)
function nextEdge(e: number) {
  return e % 3 === 2 ? e - 2 : e + 1;
}

// previous halfedge within a triangle
function prevEdge(e: number) {
  return e % 3 === 0 ? e + 2 : e - 1;
}

// Proper segment intersection: true when segments (a, b) and (c, d) cross in their
// interiors. Shared endpoints or collinear touching do not count as a crossing.
function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
) {
  const d1 = orient(cx, cy, dx, dy, ax, ay);
  const d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy);
  const d4 = orient(ax, ay, bx, by, dx, dy);
  return (
    ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
    ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
  );
}

function inCircle(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  px: number,
  py: number,
) {
  const dx = ax - px;
  const dy = ay - py;
  const ex = bx - px;
  const ey = by - py;
  const fx = cx - px;
  const fy = cy - py;

  const ap = dx * dx + dy * dy;
  const bp = ex * ex + ey * ey;
  const cp = fx * fx + fy * fy;

  return (
    dx * (ey * cp - bp * fy) -
      dy * (ex * cp - bp * fx) +
      ap * (ex * fy - ey * fx) <
    0
  );
}
