import type { Decorator } from '@storybook/react-vite';
import type { InputType } from 'storybook/internal/csf';
import { useArgs, useEffect, useRef } from 'storybook/preview-api';
import {
  DEFAULT_WATER_OPTICS,
  type WaterOptics,
  type WaterTintBy,
} from '../../sdk/weather/water-optics';

/** Two clarities to switch between at once in the stories: the North Sea's, and to see the seabed. */
const CLARITIES = { realistic: DEFAULT_WATER_OPTICS.clarity, clear: 750 };

export type WaterClarityName = keyof typeof CLARITIES;

/** What the quick switch over a clarity slider shows: `custom` where the slider is at neither. */
export type WaterClaritySwitch = WaterClarityName | 'custom';

/** A named clarity and the default colour, as a story's args start from them. */
export const waterOpticsArgsOf = (name: WaterClarityName = 'realistic') => ({
  color: DEFAULT_WATER_OPTICS.color,
  clarity: CLARITIES[name],
});

/** A water's look (`optics`) from a story's colour and clarity args. */
export const waterOpticsFromArgs = (
  color: string,
  clarity: number,
): Required<WaterOptics> => ({ color, clarity });

/**
 * The control for a water's colour (`optics.color`) in `category`: one colour for every part
 * of it, the surface, the view in it, and a `ZoneStack`'s walls and tint.
 */
export const waterColorArgType = (category: string): InputType => ({
  control: { type: 'color' },
  description:
    'The colour of water too deep to see through (`optics.color`): the sea\u2019s own tone, the view in it, and the walls\u2019. What lies in the water fades toward it. The default, `#102c3a`, is the offshore North Sea\u2019s.',
  table: { category },
});

/** The control for how far one sees through a water (`optics.clarity`) in `category`. */
export const waterClarityArgType = (category: string): InputType => ({
  control: { type: 'range', min: 1, max: 1000, step: 1 },
  description:
    'How far one sees through the water, in metres (`optics.clarity`): nothing farther off through it shows. The North Sea\u2019s is about 15.',
  table: { category },
});

/** The control for what tints what lies in a water (`tintBy`) in `category`. */
export const waterTintByArgType = (category: string): InputType => ({
  control: { type: 'inline-radio' },
  options: ['surface', 'depth'] satisfies WaterTintBy[],
  description:
    '`surface` (the default), the cheapest: the sea\u2019s surface lies over what is in the water with one tint, and from in it the scene\u2019s fog hides what is far off. `depth`: everything in the water tints itself, by its own depth and distance, and the surface only reflects. Changing it compiles the shaders again.',
  table: { category },
});

/** The control for the quick switch over a clarity slider ({@link waterClaritySwitchDecorator}). */
export const waterClaritySwitchArgType = (category: string): InputType => ({
  control: { type: 'inline-radio' },
  options: [...Object.keys(CLARITIES), 'custom'],
  description:
    'Sets the clarity slider at once: `realistic` to 15 m, `clear` to 750 m, which shows the seabed. A control of the story\u2019s, not a prop.',
  table: { category },
});

const nameOf = (clarity: number): WaterClaritySwitch =>
  (Object.keys(CLARITIES) as WaterClarityName[]).find(
    name => CLARITIES[name] === clarity,
  ) ?? 'custom';

/** The clarity args the stories have, and the switch over each. */
const SWITCHES = {
  clarity: 'claritySwitch',
  opticsClarity: 'opticsClaritySwitch',
  seaClarity: 'seaClaritySwitch',
} as const;

/** The switch as a story's arg starts, for its clarity. */
export const waterClaritySwitchOf = nameOf;

/**
 * Keeps a story's clarity slider and the switch over it in step: `claritySwitch` over `clarity`,
 * `opticsClaritySwitch` over `opticsClarity`, `seaClaritySwitch` over `seaClarity`, whichever
 * the story has. Add it last (outermost): `useArgs` is valid only in a decorator.
 */
export const waterClaritySwitchDecorator: Decorator = Story => {
  const [args, updateArgs] = useArgs<Record<string, unknown>>();
  const arg = (Object.keys(SWITCHES) as (keyof typeof SWITCHES)[]).find(
    name => args[name] !== undefined && args[SWITCHES[name]] !== undefined,
  );
  const clarity = arg && (args[arg] as number);
  const chosen = arg && (args[SWITCHES[arg]] as WaterClaritySwitch);
  const was = useRef(chosen);
  useEffect(() => {
    if (!arg || clarity === undefined) return;
    const picked = chosen !== was.current;
    was.current = chosen;
    if (picked && chosen && chosen !== 'custom') {
      if (clarity !== CLARITIES[chosen])
        updateArgs({ [arg]: CLARITIES[chosen] });
      return;
    }
    // The slider moved: the switch follows it.
    const name = nameOf(clarity);
    if (name !== chosen) {
      was.current = name;
      updateArgs({ [SWITCHES[arg]]: name });
    }
  }, [arg, clarity, chosen, updateArgs]);
  return Story();
};
