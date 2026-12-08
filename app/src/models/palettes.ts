// Categorical palettes keep adjacent topology items separated by hue and lightness.
// Status and endpoint colors remain semantic and are defined with their consumers.
export const namespacePalette = [
  '#22c7c9', '#9b8cff', '#ff9f43', '#56d364',
  '#f26b9a', '#f3d264', '#5ab0ff', '#d86cff',
];

export const ownerPalette = [
  '#35d0d0', '#a18cff', '#ffab52', '#63d879',
  '#f47ca8', '#f0d55c', '#66b8ff', '#d878ed',
];

export const nodePalette = [
  '#4dc9d1', '#8f82e8', '#f09a4d', '#62c879', '#e87098',
  '#d8bd55', '#579bd9', '#c873d9', '#55b99b', '#d77a5d',
];

export const podPalette = [
  '#39c8d0', '#a08cff', '#ffad4f', '#63d97b',
  '#f47ca8', '#f0d45c', '#62b5ff', '#d978eb',
];

export function categoricalColor(key: string, palette: readonly string[]) {
  let hash = 0;
  for (const character of key) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length];
}
