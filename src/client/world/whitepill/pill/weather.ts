import type { Weather } from './glass';

/** Linear HDR would hide the print colours, so skies are written as they should look and lit by `light`. */
export const WEATHER = {
  night: { zenith: '#160f35', horizon: '#553a78', light: '#6f64b0', cloud: '#6a5a9c', shade: '#2b2152' },
  plum: { zenith: '#3a2350', horizon: '#e0705a', light: '#c9789a', cloud: '#ee9a8c', shade: '#6b3f74' },
  noon: { zenith: '#1676c0', horizon: '#cfe8ea', light: '#d9cdb6', cloud: '#ffffff', shade: '#9dbfdd' },
  amber: { zenith: '#d9731f', horizon: '#ffcf80', light: '#e0a765', cloud: '#fff0cf', shade: '#d98a4d' },
  peach: { zenith: '#ee7f63', horizon: '#ffdcb8', light: '#dfae88', cloud: '#fff1e0', shade: '#e29a86' },
  cream: { zenith: '#d8b98a', horizon: '#fff0d0', light: '#dccaa8', cloud: '#fffaf0', shade: '#dcc4a2' },
  white: { zenith: '#c9dbe2', horizon: '#fbf8f0', light: '#dad5cb', cloud: '#ffffff', shade: '#d3dbe0' },
} satisfies Record<string, Weather>;
