# Generators

Generators are special factory functions that can be used by components to externalize data fetching and processing. 

The following table gives an overview of the generators required for each component. The generator function needs to be added to the `GeneratorRegistry` with the generator key listed here for the component to work!

The generator keys are exported as variables, named according to the generator key column, and can be imported from `@equinor/videx-3d`.

The generator functions can be imported from `@equinor/videx-3d/generators` (default implementations).

**Note:** The default generators have data dependencies. Please see [data docs](./data.md) for more information.

| Component | Key | Default generator function | Data dependencies |
|--|--|--|--|
| **BasicTrajectory** | basicTrajectory | generateBasicTrajectory | - position-logs |
| **CasingAnnotations** | casingToolAnnotations | generateCasingAnnotations | - position-logs<br/>- casings |
| **Casings** | casings | generateCasings | - position-logs<br/>- casings |
| **CompletionAnnotations** | completionToolAnnotations | generateCompletionToolAnnotations | - position-logs<br/>- completion-tools |
| **CompletionTools** | completionTools | generateCompletionTools | - position-logs<br/>- completion-tools |
| **Zone** | surfaceZone | generateSurfaceZone | - surface-values<br/>- relief-meta, relief-values _(with `ZoneStack.relief`: the sea bed on the relief, see [tiles](./tiles.md))_ |
| **Zone** / **ZoneStack** _(wellbore cut source)_ | wellboreOutline | generateWellboreOutline | - wellbore-headers<br/>- position-logs<br/>- surface-values |
| **WellboreFormationColumn** | wellboreFormationColumn | generateWellboreFormationColumnGeometries | - position-logs<br/>- formations |
| **DepthMarkers** | depthMarkers | generateDepthMarkers | - position-logs |
| **Perforations** | perforationSymbols | generatePerforations | - position-logs<br/>- perforations |
| **Perimeter** | perimeterGeometry | generatePerimeterGeometry | - position-logs |
| **FormationMarkers** | formationSymbols | generateFormationMarkers | - position-logs<br/>- formations |
| **Shoes** | shoeSymbols | generateShoes | - position-logs<br/>- casings |
| **GeoPolygons** _(each geographic square's polygons for drawing per pixel; the polygons come with the call)_ | vectorCells | generateVectorCells | _none_ |
| **GeoRelief** _(its data tiles: a `Scenery`'s sea and clouds and a `Minimap` in the same `World` read the same)_; **Minimap** / **GeoMap** _(where no `GeoRelief` in its `World` holds the same relief: a store of its own, their relief alone)_ | dataTile | generateDataTile | - relief-meta<br/>- relief-values |
| **GeoRelief** _(a data tile's meshes, built onto its heights already in: a tile a map loaded first)_ | dataTileMeshes | generateDataTileMeshes | - relief-meta<br/>- relief-values |
| **Surface** | surfaceGeometry | generateSurfaceGeometry | - surface-meta<br/>- surface-values |
| **Surface** | surfaceTextures | generateSurfaceTextureData | - surface-meta<br/>- surface-values |
| **Trajectory** | trajectory | generateTrajectory | - position-logs |
| **TubeTrajectory** _(deprecated — use Trajectory)_ | tubeTrajectory | generateTubeTrajectory | - position-logs |
| **WellboreBounds** | wellboreBounds | calculateWellboreBounds | - position-logs |
| **WellboreLabel** | wellboreLabel | generateWellboreLabel | - position-logs<br/>- wellbore-headers |
| **WellboreSeismicSection** | wellboreSeismicSection | generateWellboreSeismicSection | - wellbore-seismic-section |

For work done every frame, with state kept between runs (the relief's choice of tiles,
`dataTileFrameTask`, among `LIBRARY_COMPANION_TASKS`), see the [companion](./companion.md) worker
instead.

## Generator function
A generator function is simply an async function that will have a all the read methods from the `store` interface available in its scope (accessed using the `this` keyword):

```ts
export async function myGeneratorFunction(this: ReadonlyStore, id: string) {
  // get data
  const data = await this.get('data-set', id)

  // use the data to generate geometry or whatever is required by the component

  // return processed data 
}
```
Have a look in the [source code](https://github.com/equinor/videx-3d/tree/main/src/generators) to see examples of how generator functions can be implemented.

Note that if the generators are run in a web worker context, you need to be aware of how data is moved from one thread to another (see [The structured clone algorithm](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm)).

As data is serialized and copied when passed across threads, you should take advantage of data types that are [_transferable_](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects). This can be done using the [`transfer`](https://github.com/GoogleChromeLabs/comlink?tab=readme-ov-file#comlinktransfervalue-transferables-and-comlinkproxyvalue) function with `comlink` in the return statement:

```ts
return transfer(data, [buffers])
```

## Partial results
A generator can hand back results BEFORE it returns — e.g. each layer of a stack
as soon as it is built — through a callback the caller passes as an argument
(`PartialSink`). Across a worker boundary the `GeneratorsProvider` proxies any
function argument with comlink, so the same generator works with a local and a
remote registry.

```ts
export async function myGenerator(
  this: ReadonlyStore,
  id: string,
  onPartial?: PartialSink<MyPacket>,
) {
  try {
    for (const part of parts) {
      // moved, not copied, across the worker boundary — and detached here
      emitPartial(onPartial, part, [part.values.buffer])
    }
    return summary
  } finally {
    // ⚠️ required: a proxied callback holds a MessagePort open until released
    releasePartialSink(onPartial)
  }
}

// caller
const generator = useGenerator<Summary>('myGenerator')
generator(id, (part: MyPacket) => { /* show it */ })
```

- The callback is optional, so callers that pass none get today's behaviour.
- Across a worker each partial is fire-and-forget: it may arrive after the
  generator's return value, so a caller that needs both must wait for both.
- An error thrown by the caller's handler is logged, never thrown into the
  generator.
- Ignore partials from a run the caller has already superseded.

## GeneratorRegistry
The `GeneratorRegistry` class is used to inject the generator functions you need in your project. It is a simple key-value store that maps a generator function to a key:

```ts
const registry = new GeneratorRegistry()

// add the generators required
registry.add(basicTrajectory, generateBasicTrajectory)
...

// if you want to run the generators in a web worker, use comlink to expose the
// instance as an endpoint
expose(registry)

```

## GeneratorsProvider
Components access the generator registry with the `useGenerator` hook (see below). This hook uses the context provided by the `GeneratorsProvider`, which must be added as a child of the `DataProvider`:

```tsx
<>
  <DataProvider store={store}>
    <GeneratorsProvider registry={registry}>
      { /* components */ } 
    </GeneratorsProvider>
  </DataProvider>
</>
```

Providers nest: `useGenerator` asks the nearest one. To keep one kind of work from waiting
on another — a sky's relief tiles streaming while a column builds, say — give it a worker of
its own, with a second registry holding its generators, around the components that use them.
Each provider connects to the store on its own port:

```tsx
<GeneratorsProvider registry={registry}>
  <ZoneStack /* builds on the first worker */ />
  <GeneratorsProvider registry={sceneryRegistry /* dataTile, dataTileMeshes */}>
    <Scenery>
      <SceneryStage /* ... */ />
    </Scenery>
  </GeneratorsProvider>
</GeneratorsProvider>
```

### A pool of workers
`registry` also takes an array: registries holding the same generators, one per worker. Each
call goes to the one with the fewest calls under way, so independent work (the relief's tiles,
say) builds on several cores at once. Pass the same array every render (memoise it).

Some generators keep state on their worker between calls: a `ZoneStack`'s column is cached
across its zones, held and released by its stacks, and its builds supersede one another
(`surfaceZone`, `stackSea`, `stackRelease`). Their calls must all reach the same worker, so
they are grouped by `affinity` (generator key to group name): a group's calls all go to the
worker its first call went to. `DEFAULT_GENERATOR_AFFINITY` holds the library's groups, and
an `affinity` prop is merged over it — add your own generators that keep state there.

```tsx
const pool = useMemo(
  () => Array.from({ length: 3 }, () => wrap<GeneratorRegistry>(new Worker(url))),
  [],
)

<GeneratorsProvider registry={pool} affinity={{ myStatefulGenerator: 'mine' }}>
  { /* components */ }
</GeneratorsProvider>
```

Each worker connects to the store on its own port and keeps its own caches: what a
generator reads once per worker (a relief layer's preparation, say) is read once per worker.
The stories' `SceneryGenerators` pools up to 3 workers (half the cores) for the sky.

## useGenerator
A component can request a generator function using the React hook `useGenerator<TReturnType>({key})`. This will return an async function that can be used within the component to  invoke the registered generator function.

In typescript, add the return type expected using the generic.