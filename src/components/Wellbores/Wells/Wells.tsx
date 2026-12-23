import { group } from 'd3-array';
import {
  forwardRef,
  Fragment,
  ReactNode,
  useImperativeHandle,
  useMemo,
} from 'react';
import { calculateWellSegments } from '../../../sdk/data/helpers/well-helpers';
import { WellboreHeader } from '../../../sdk/data/types/WellboreHeader';

/**
 * Wells props
 * @expand
 */
export type WellsProps = {
  /** Every wellbore of the wells. */
  wellbores: WellboreHeader[];
  /** The ids of those to draw. Default all. */
  included?: string[];
  /** The id of one to draw from its top, rather than from where it leaves its parent. */
  selected?: string;
  /**
   * Draws a wellbore, given the depth to draw it from, whether it is selected, and whether it
   * is of the same well as the one selected.
   */
  renderWellbore?: (
    wellbore: WellboreHeader,
    startMsl: number,
    isSelected: boolean,
    isActiveWell: boolean,
    sequence: number,
    index: number,
  ) => ReactNode;
  /** Anything to draw beside them. */
  children?: ReactNode;
};

/**
 * What a `ref` to `Wells` gives.
 */
export type WellsRefType = {
  /** A wellbore's header, by its id. */
  getHeader: (id: string) => WellboreHeader;
};

// TODO: See if we can optimize the calculations of segments
function calculateSegments(
  allWellbores: WellboreHeader[],
  includedWellbores: string[],
  selected?: string,
) {
  //console.time('calculateSegments')
  const idLookup = new Map<string, WellboreHeader>(
    allWellbores.map(w => [w.id, w]),
  );
  const grouped = group(allWellbores, d => d.well);
  const includedGrouped = group(
    includedWellbores
      .filter(id => idLookup.has(id))
      .map(id => idLookup.get(id)!),
    d => d.well,
  );

  const allSegments: Record<string, [number, number]> = {};

  grouped.forEach((wellbores, well) => {
    const included = includedGrouped.get(well) || [];

    const dictionary = Object.fromEntries(wellbores.map(w => [w.name, w]));
    const wellSegments = calculateWellSegments(dictionary, included, selected);
    Object.assign(allSegments, wellSegments);
  });

  //console.log(allSegments)
  //console.timeEnd('calculateSegments')
  return allSegments;
}

/**
 * Many wellbores, grouped by the well they belong to. It works out where each wellbore should start,
 * so that wellbores of one well don't draw the part they share twice, from their order and which of
 * them are included.
 *
 * Draw each with `renderWellbore`, which is given the wellbore, the depth to start at (`fromMsl`), and
 * whether it is selected.
 *
 * @example
 * <Wells
 *   wellbores={wellbores}
 *   included={included}
 *   selected={selected}
 *   renderWellbore={(wellbore, fromMsl, isSelected) => {
 *     return (
 *       <Wellbore id={wellbore.id} fromMsl={fromMsl}>
 *         <BasicTrajectory color={isSelected ? 'red' : 'white'} />
 *       </Wellbore>
 *     )
 *   }}
 * />
 *
 * @see [Storybook](/videx-3d/?path=/docs/components-wellbores-wells--docs)
 *
 * @group Components
 */
export const Wells = forwardRef<WellsRefType, WellsProps>(
  (
    {
      wellbores,
      included = wellbores.map(d => d.id),
      selected,
      renderWellbore,
      children,
    }: WellsProps,
    fref,
  ) => {
    const dictionary = useMemo<Record<string, WellboreHeader>>(
      () => Object.fromEntries(wellbores.map(w => [w.id, w])),
      [wellbores],
    );

    const segments = useMemo(
      () => calculateSegments(wellbores, included, selected),
      [wellbores, included, selected],
    );

    const activeWell = useMemo(() => {
      if (!selected) return null;

      const header = wellbores.find(w => w.id === selected);
      return header ? header.well : null;
    }, [selected, wellbores]);

    const api = useMemo<WellsRefType>(() => {
      const getHeader = (id: string) => {
        return dictionary[id];
      };

      return {
        getHeader,
      };
    }, [dictionary]);

    useImperativeHandle(fref, () => api, [api]);

    return (
      segments && (
        <>
          {renderWellbore &&
            included.map((id, i) => (
              <Fragment key={id}>
                {dictionary[id] &&
                  segments[id] &&
                  renderWellbore(
                    dictionary[id],
                    segments[id][0],
                    selected === id,
                    dictionary[id].well === activeWell,
                    segments[id][1],
                    i,
                  )}
              </Fragment>
            ))}
          {children}
        </>
      )
    );
  },
);
