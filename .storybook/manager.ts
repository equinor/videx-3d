import { addons } from 'storybook/manager-api';
import { PREVIEW_KEYDOWN } from 'storybook/internal/core-events';
import theme from './theme';

// No Storybook shortcuts: they take Alt and plain keys (1, 2, 3 move the focus, Alt+arrows change
// the story) that the stories' camera keys and gestures use (`CameraNavigation`).
addons.setConfig({
  theme,
  enableShortcuts: false,
});

const COLLAPSE_CONTROLS = 'videx/collapse-controls';

// The Controls panel's group rows: a row titled "Hide <group> items" while open, "Show <group>
// items" while closed, toggled by its button.
const controlGroupRows = () =>
  [
    ...document.querySelectorAll<HTMLTableRowElement>(
      '#storybook-panel-root table tbody tr[title]',
    ),
  ].filter(row => /^(Hide|Show) .* items$/.test(row.title));

// Every open control group closed, or, with none open, every group opened.
const toggleControlGroups = () => {
  const rows = controlGroupRows();
  const open = rows.filter(row => row.title.startsWith('Hide '));
  for (const row of open.length > 0 ? open : rows)
    row.querySelector('button')?.click();
};

type KeyLike = {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  code: string;
};

const isAltC = (event: KeyLike) =>
  event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.shiftKey &&
  event.code === 'KeyC';

// Alt+C, our own with Storybook's shortcuts off: in the manager, and from the story's frame
// (which forwards its key presses, as `PREVIEW_KEYDOWN`), but not while typing in a field.
addons.register(COLLAPSE_CONTROLS, api => {
  document.addEventListener('keydown', event => {
    const target = event.target as HTMLElement | null;
    if (
      target?.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
    )
      return;
    if (!isAltC(event)) return;
    event.preventDefault();
    toggleControlGroups();
  });
  api.on(PREVIEW_KEYDOWN, ({ event }: { event: KeyLike }) => {
    if (isAltC(event)) toggleControlGroups();
  });
});
