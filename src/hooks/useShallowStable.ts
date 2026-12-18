import { useRef } from 'react';

/**
 * `value`, the same object while its own properties are the same (by `Object.is`): props
 * gathered with `...rest` are a new object every render, so a child element made from them is
 * new too, and drawn again, even when nothing it takes has changed.
 */
export function useShallowStable<T extends object>(value: T): T {
  const held = useRef(value);
  if (held.current !== value && !shallowEqual(held.current, value))
    held.current = value;
  return held.current;
}

function shallowEqual(a: object, b: object): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    )
      return false;
  }
  return true;
}
