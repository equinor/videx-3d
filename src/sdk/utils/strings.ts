/**
 * A number made from a text: the same for the same text.
 *
 * @group Utils
 */
export function calculateHashValue(str?: string) {
  let hash: number = 0,
    i: number,
    chr: number;

  if (!str || str.length === 0) return hash;
  for (i = 0; i < str.length; i++) {
    chr = str.charCodeAt(i);
    hash = (hash << 5) - hash + chr;
    hash |= 0; // Convert to 32bit integer
  }
  return hash;
}

/**
 * A text with a capital letter in each word.
 *
 * @group Utils
 */
export function titleCase(str: string) {
  return str.replace(/(^|\s)\S/g, t => t.toUpperCase());
}
