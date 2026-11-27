import {
  type CameraKey,
  type CameraNavigationBindings,
  describeCameraKey,
} from '../../sdk/managers/camera-bindings';
import {
  CAMERA_NAVIGATOR_NOTICE,
  type CameraNavigatorState,
} from '../../sdk/managers/CameraNavigator';

const BOX = {
  position: 'absolute',
  zIndex: '20',
  font: '12px sans-serif',
  color: '#fff',
  background: 'rgba(0, 0, 0, 0.6)',
  borderRadius: '4px',
  pointerEvents: 'none',
  whiteSpace: 'nowrap',
} as const;

const first = (list: CameraKey[]) =>
  list.length ? describeCameraKey(list[0]) : '';
const either = (...keys: string[]) => keys.filter(Boolean).join(' or ');

// A line for each mode on, with its keys: both shown while flying in target mode.
function modeLines(
  state: CameraNavigatorState,
  bindings: CameraNavigationBindings,
): string[] {
  const cancel = first(bindings.cancel);
  const lines: string[] = [];
  if (state.fly) {
    const leave = either(first(bindings.flyMode), cancel);
    lines.push(
      `Fly mode: the mouse turns the view.${leave ? ` ${leave} leaves it.` : ''}`,
    );
  }
  if (state.target) {
    const keep = first(bindings.targetMode);
    const pace = [
      bindings.boost && `${bindings.boost} faster`,
      bindings.precision && `${bindings.precision} slower`,
    ].filter(Boolean);
    const parts = [
      `Target mode: the move keys move the target${pace.map(p => `, ${p}`).join('')}.`,
    ];
    const ends = [
      keep && `${keep} keeps it`,
      cancel && `${cancel} puts it back`,
    ]
      .filter(Boolean)
      .join(', ');
    if (ends) parts.push(`${ends}.`);
    lines.push(parts.join(' '));
  }
  return lines;
}

// Each row of the keys shown: what it does, and its keys.
function helpRows(
  bindings: CameraNavigationBindings,
  goThere: boolean,
): [string, string][] {
  const keys = (list: CameraKey[]) =>
    [...new Set(list.map(describeCameraKey))].join(' ');
  const rows: [string, string][] = [];
  const row = (label: string, ...lists: CameraKey[][]) => {
    const text = lists.map(keys).filter(Boolean).join(' / ');
    if (text) rows.push([label, text]);
  };
  row('Move', [
    ...bindings.forward,
    ...bindings.left,
    ...bindings.backward,
    ...bindings.right,
  ]);
  row('Up, down', [...bindings.up, ...bindings.down]);
  if (bindings.boost) rows.push(['Faster while held', bindings.boost]);
  if (bindings.precision) rows.push(['Slower while held', bindings.precision]);
  row('Speed ×2, ÷2', bindings.faster, bindings.slower);
  row('Fly mode: the mouse turns the view', bindings.flyMode);
  row('Target mode: the move keys move the target', bindings.targetMode);
  if (goThere && bindings.goThere) {
    rows.push(['Fly to the ground or sea', `${bindings.goThere}+click`]);
    if (bindings.instant && bindings.instant !== bindings.goThere)
      rows.push([
        'Go there at once',
        `${bindings.goThere}+${bindings.instant}+click`,
      ]);
  }
  row('Home', bindings.home);
  if (bindings.instant)
    row(
      'Home at once',
      bindings.home.map(key => `${bindings.instant}+${key}`),
    );
  row('Back to the view before', bindings.previous);
  row('Save a view, go to it', bindings.saveView, bindings.recallView);
  row('Level the horizon', bindings.level);
  row('Face north', bindings.north);
  row('Show or hide these keys', bindings.help);
  return rows;
}

/**
 * What a `CameraNavigation` shows over the canvas: a notice (the speed, a view saved), what the
 * mode is, and the keys.
 */
export class NavigationUi {
  private readonly notice: HTMLDivElement;
  private readonly mode: HTMLDivElement;
  private readonly help: HTMLDivElement;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private lastCount = 0;
  private shownBindings: CameraNavigationBindings | null = null;
  private shownGoThere = false;

  constructor(private readonly parent: HTMLElement) {
    const document = parent.ownerDocument;
    this.notice = document.createElement('div');
    Object.assign(this.notice.style, BOX, {
      left: '50%',
      bottom: '24px',
      transform: 'translateX(-50%)',
      padding: '4px 10px',
      display: 'none',
    });
    this.mode = document.createElement('div');
    Object.assign(this.mode.style, BOX, {
      left: '50%',
      top: '12px',
      transform: 'translateX(-50%)',
      padding: '4px 10px',
      whiteSpace: 'pre',
      textAlign: 'center',
      display: 'none',
    });
    this.help = document.createElement('div');
    Object.assign(this.help.style, BOX, {
      left: '12px',
      bottom: '12px',
      padding: '8px 10px',
      display: 'none',
    });
    parent.append(this.notice, this.mode, this.help);
  }

  /** Show `state`; the keys as `bindings` has them, the click to go there among them where it goes somewhere. */
  update(
    state: CameraNavigatorState,
    bindings: CameraNavigationBindings,
    goThere: boolean,
  ) {
    if (state.messageCount !== this.lastCount && state.message) {
      this.lastCount = state.messageCount;
      this.notice.textContent = state.message;
      this.notice.style.display = '';
      if (this.noticeTimer) clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => {
        this.notice.style.display = 'none';
      }, CAMERA_NAVIGATOR_NOTICE * 1000);
    }
    const lines = modeLines(state, bindings);
    this.mode.textContent = lines.join('\n');
    this.mode.style.display = lines.length ? '' : 'none';
    if (
      state.help &&
      (bindings !== this.shownBindings || goThere !== this.shownGoThere)
    ) {
      this.shownBindings = bindings;
      this.shownGoThere = goThere;
      this.renderHelp(bindings, goThere);
    }
    this.help.style.display = state.help ? '' : 'none';
  }

  dispose() {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.notice.remove();
    this.mode.remove();
    this.help.remove();
  }

  private renderHelp(bindings: CameraNavigationBindings, goThere: boolean) {
    const document = this.parent.ownerDocument;
    const table = document.createElement('table');
    table.style.borderSpacing = '10px 2px';
    for (const [label, keys] of helpRows(bindings, goThere)) {
      const tr = document.createElement('tr');
      const what = document.createElement('td');
      what.textContent = label;
      const which = document.createElement('td');
      which.textContent = keys;
      which.style.fontFamily = 'monospace';
      tr.append(what, which);
      table.append(tr);
    }
    const title = document.createElement('div');
    title.textContent = 'Camera keys';
    title.style.fontWeight = 'bold';
    title.style.marginBottom = '4px';
    this.help.replaceChildren(title, table);
  }
}
