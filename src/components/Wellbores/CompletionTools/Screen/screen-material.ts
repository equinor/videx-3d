import {
  Color,
  ShaderLib,
  ShaderMaterial,
  Uniform,
  UniformsUtils,
} from 'three';
import { attachOitVariants } from '../../../../rendering/oit-material';
import fragmentShader from './shaders/fragment.glsl';
import vertexShader from './shaders/vertex.glsl';

/**
 * A material with a fine pattern of two colours, for the screens of a completion.
 */
export class ScreenMaterial extends ShaderMaterial {
  constructor(params: any = {}) {
    super({
      uniforms: UniformsUtils.merge([
        UniformsUtils.clone(ShaderLib['lambert'].uniforms),
        {
          uColor1: new Uniform(new Color(params.color || 'white')),
          uColor2: new Uniform(new Color(params.color || 'black')),
        },
      ]),
      vertexShader,
      fragmentShader,
    });

    this.setValues(params);

    this.lights = true;
    this.fog = true;

    attachOitVariants(this);
  }

  /** The first colour. */
  get color1() {
    return this.uniforms.uColor1.value;
  }

  set color1(value: any) {
    this.uniforms.uColor1.value.set(value);
  }

  /** The second colour. */
  get color2() {
    return this.uniforms.uColor2.value;
  }

  set color2(value: any) {
    this.uniforms.uColor2.value.set(value);
  }
}
