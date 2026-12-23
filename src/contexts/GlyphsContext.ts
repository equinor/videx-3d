import { createContext } from 'react';
import { Texture, UniformsGroup } from 'three';
import { EncodedTextSegment, EncodedTextTexture } from '../sdk/utils/glyphs';

/**
 * GlyphsContext props
 * @expand
 */
export type GlyphsContextProps = {
  /** The font's image. */
  glyphAtlas: Texture;
  /** How many characters it has. */
  glyphsCount: number;
  /** Where each character is in the image, for a shader. */
  glyphData: UniformsGroup;
  /** A text as the places of its characters in the font. */
  encodeText: (text: string) => EncodedTextSegment;
  /** One or more texts as a texture, for a shader to write. */
  encodeTextTexture: (textSegments: string[] | string) => EncodedTextTexture;
  /** Free what it holds on the GPU. It cannot be used after. */
  dispose: () => void;
};

/**
 * Glyphs context
 * @group Contexts
 */
export const GlyphsContext = createContext<GlyphsContextProps | null>(null);
