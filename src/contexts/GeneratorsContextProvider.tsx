import { Remote, createEndpoint, proxy, transfer } from 'comlink';
import PQueue from 'p-queue';
import {
  ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GeneratorRegistry } from '../sdk/data/GeneratorRegistry';
import { wireGeneratorArgs } from '../sdk/data/partial-results';
import { DataContext } from './DataContext';
import { createGeneratorRouter } from './generator-router';
import { GeneratorsContext } from './GeneratorsContext';

type Registry = GeneratorRegistry | Remote<GeneratorRegistry>;

/**
 * The library's generators that keep state on their worker between calls, by group: a
 * `ZoneStack`'s column, cached across its zones, held and released by its stacks, and its
 * builds superseding one another. Their calls go to one worker of a pool.
 *
 * @group Components
 */
// ⚠️ The keys are `surfaceZone`, `stackSea` and `stackRelease` of components/Zones/zone-defs,
// written out: that module brings much of the library with it (tests/generators-pool.test.ts).
export const DEFAULT_GENERATOR_AFFINITY: Readonly<Record<string, string>> = {
  surfaceZone: 'zone-stack',
  stackSea: 'zone-stack',
  stackRelease: 'zone-stack',
};

/**
 * GeneratorsProvider props
 * @expand
 */
export type GeneratorsProviderProps = {
  /**
   * the generators: a registry, or several holding the same generators (a pool, one per
   * worker), each call sent to the one with the fewest calls under way — but those of a
   * group in `affinity`, which stay on one. Pass the same array every render
   */
  registry: Registry | readonly Registry[];
  /**
   * with a pool, the generators that keep state on their worker between calls, by group
   * (generator key to group): a group's calls all go to one worker. Merged over
   * {@link DEFAULT_GENERATOR_AFFINITY}
   */
  affinity?: Readonly<Record<string, string>>;
  /** The most generators run at a time. Default no limit. */
  concurrency?: number;
  /** Aborts the requests still waiting. */
  signal?: AbortSignal;
  /** What uses the generators. */
  children: ReactNode;
};

function isRemoteRegistry(
  registry: GeneratorRegistry | Remote<GeneratorRegistry>,
): registry is Remote<GeneratorRegistry> {
  const remoteRegistry = registry as Remote<GeneratorRegistry>;
  return !!remoteRegistry[createEndpoint];
}

/**
 * Provides sub components with the `GeneratorRegistry`, which allow access to the
 * registered _generator_ functions. You can create your own provider if needed, but it will need to
 * provide an implementation of the `GeneratorsContext`.
 *
 * @example
 * <GeneratorsProvider registry={registry}>
 *  { ... }
 * </GeneratorsProvider>
 *
 * @remarks
 * Components should use the `useGenerator` hook to access generator functions.
 *
 * @see {@link GeneratorRegistry}
 * @see {@link GeneratorsContext}
 * @see {@link useGenerator}
 * @see [Generators](/videx-3d/docs/documents/generators.html)
 *
 * @group Components
 */
export const GeneratorsProvider = ({
  registry,
  affinity,
  concurrency = Infinity,
  signal,
  children,
}: GeneratorsProviderProps) => {
  const [isReady, setIsReady] = useState(false);
  const queue = useRef<PQueue>(new PQueue({ concurrency }));
  const suspended = useRef(false);

  const dataContext = useContext(DataContext);

  const registries = useMemo<readonly Registry[]>(
    () => (Array.isArray(registry) ? registry : [registry as Registry]),
    [registry],
  );
  const isRemote = useMemo(() => isRemoteRegistry(registries[0]), [registries]);
  const affinityKey = JSON.stringify(affinity ?? {});

  const registryContext = useMemo(() => {
    const router = createGeneratorRouter(registries.length, {
      ...DEFAULT_GENERATOR_AFFINITY,
      ...(JSON.parse(affinityKey) as Record<string, string>),
    });
    const invoke = async <T,>(key: string, priority: number, args: any[]) => {
      if (suspended.current) return Promise.reject('aborted');
      return queue.current.add(
        () => {
          if (suspended.current) return Promise.reject('aborted');
          const [at, done] = router.start(key);
          // A callback argument (a `PartialSink`) has to be proxied to cross the
          // worker — here rather than at enqueue, so an aborted call opens no port.
          return Promise.resolve(
            registries[at].invoke<T>(key, ...wireGeneratorArgs(args, isRemote)),
          ).finally(done);
        },
        { priority },
      ) as T;
    };
    return { invoke };
  }, [registries, isRemote, affinityKey]);

  useEffect(() => {
    const currentQueue = queue.current;
    return () => {
      if (currentQueue) {
        currentQueue.clear();
      }
    };
  }, []);

  useEffect(() => {
    suspended.current = !!signal?.aborted;
  }, [signal]);

  useEffect(() => {
    if (!dataContext) return;
    let cancelled = false;
    if (dataContext.isRemote && isRemote) {
      // Each registry (each worker of a pool) on a channel of its own.
      Promise.all(
        registries.map(at =>
          dataContext.connectByMessagePort().then(port => {
            if (!port) throw Error('Unable to get port!');
            // ⚠️ The port is TRANSFERRED, so this side cannot close it. The registry
            // releases the previous proxy instead, which closes both ends.
            return at.connectRemoteStore(transfer(port, [port]));
          }),
        ),
      ).then(() => {
        if (!cancelled) setIsReady(true);
      });
    } else {
      const store = dataContext.connect();
      if (store) {
        for (const at of registries)
          at.setStore(isRemote ? proxy(store) : store);
        setIsReady(true);
      }
    }
    return () => {
      cancelled = true;
    };
  }, [dataContext, registries, isRemote]);

  useEffect(() => {
    if (signal && !signal.aborted) {
      function onAbort() {
        suspended.current = true;
        queue.current?.clear();
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }, [signal]);

  return (
    <GeneratorsContext.Provider value={registryContext}>
      {isReady && children}
    </GeneratorsContext.Provider>
  );
};
