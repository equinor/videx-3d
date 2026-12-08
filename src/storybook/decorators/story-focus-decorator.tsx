import type { Decorator } from '@storybook/react-vite';
import { useEffect } from 'storybook/preview-api';

// Whether the manager is being typed into (the sidebar's search, a control's field).
function managerTyping(): boolean {
  try {
    if (window.parent === window) return false;
    const active = window.parent.document.activeElement as HTMLElement | null;
    return (
      !!active &&
      (active.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))
    );
  } catch {
    return false;
  }
}

/**
 * The story's window takes the keyboard's focus as a story is shown, so its keys (the camera's)
 * work without a click into it first: after a reload, or a story picked in the sidebar, the
 * focus is left in the manager, and the story's window hears no key. Not while the manager is
 * being typed into. A story picked with the sidebar's arrow keys takes the focus too: a click
 * in the sidebar gives it back.
 */
export const storyFocusDecorator: Decorator = (Story, context) => {
  const { id, viewMode } = context;
  useEffect(() => {
    if (viewMode !== 'story' || managerTyping()) return;
    window.focus();
  }, [id, viewMode]);
  return <Story />;
};
