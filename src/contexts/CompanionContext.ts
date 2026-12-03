import { createContext } from 'react';
import type { Companion } from '../sdk/companion/companion';

/**
 * The companion of the nearest `CompanionProvider`: null until it is made; undefined without
 * one (`useCompanionTask` then runs its task on the main thread).
 *
 * @see {@link CompanionProvider}
 * @see [Companion](/videx-3d/docs/documents/companion.html)
 *
 * @group Contexts
 */
export const CompanionContext = createContext<Companion | null | undefined>(
  undefined,
);
