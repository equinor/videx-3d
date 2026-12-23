/**
 * The colours of a `WellMap`.
 */
export type WellMapStyles = {
  /** The width of the depth axis, in pixels. */
  depthAxisWidth: number;
  /** The depth axis. */
  depthAxisColor: string;
  /** The lines from a wellbore to the sidetracks that leave it. */
  kickoffAxisColor: string;
  /** The depth cursor. */
  cursorColor: string;
  /** The ruler at the pointer. */
  rulerColor: string;
  /** The wellbore selected. */
  activeTrackColor: string;
  /** The depth read out. */
  readoutColor: string;
  /** The text. */
  textColor: string;
  /** Whether it is made for a dark background. */
  darkMode: boolean;
};

/**
 * The `WellMap`'s colours on a dark background. The default.
 */
export const DarkTheme: WellMapStyles = {
  depthAxisWidth: 30,
  depthAxisColor: '#555',
  kickoffAxisColor: '#aaa',
  cursorColor: 'white',
  readoutColor: 'orange',
  rulerColor: 'red',
  activeTrackColor: 'white',
  textColor: 'white',
  darkMode: true,
};

/**
 * The `WellMap`'s colours on a light background.
 */
export const LightTheme: WellMapStyles = {
  depthAxisWidth: 30,
  depthAxisColor: '#ddd',
  kickoffAxisColor: '#aaa',
  cursorColor: '#aaa',
  readoutColor: 'orange',
  rulerColor: 'red',
  activeTrackColor: 'white',
  textColor: '#555',
  darkMode: false,
};
