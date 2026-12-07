// The hues the panel paints with: a project's dot and a card's tint. Chosen and ordered to be
// told apart, in normal and colour-blind vision, on the panel in both themes; their light and dark
// shades are in panel/panel.css. Red is not among them: it already means urgent and failed.

export const HUES = ['blue', 'orange', 'aqua', 'yellow', 'magenta', 'green', 'violet'] as const
export type Hue = (typeof HUES)[number]

export const HUE_LABELS: Record<Hue, string> = {
  blue: 'Blue',
  orange: 'Orange',
  aqua: 'Aqua',
  yellow: 'Yellow',
  magenta: 'Magenta',
  green: 'Green',
  violet: 'Violet'
}

export function isHue(value: unknown): value is Hue {
  return (HUES as readonly unknown[]).includes(value)
}
