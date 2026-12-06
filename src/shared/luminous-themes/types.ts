/** Per-theme Luminous Design Language tokens for the ThreadView composer. */
export interface ThemeLuminous {
  /** Near-void inner capsule fill behind draft text (high-contrast ground). */
  surface: string;
  /** Core hue of the perimeter energy ramp. */
  core: string;
  /** Hue-shifted mid stop (never a linear lightness tint). */
  mid: string;
  /** High-luminance counterpart in a neighboring hue. */
  hi: string;
  /** Third-hue additive intersection bloom (1 + 1 = 3 rule). */
  mix: string;
  /** Secondary energy anchor paired with the theme's accent2. */
  accent2: string;
  /** Incandescent inner-core highlight for subtle top specular & active dots. */
  incandescent: string;
  /** Luminous Stop button ramp start. */
  stop: string;
  /** Luminous Stop button ramp high-luminance counterpart. */
  stopHi: string;
}
