/** 各主题的配色与深浅；深浅决定 Naive 的基础主题与原生控件的 color-scheme。 */
import type { ThemeName } from '../../../../shared/theme'
import { darkColors, type ThemeColors } from './dark'
import { lightColors } from './light'
import { mossColors } from './moss'
import { slateColors } from './slate'

export interface Palette {
  readonly scheme: 'dark' | 'light'
  readonly colors: ThemeColors
}

export const PALETTES: Readonly<Record<ThemeName, Palette>> = {
  dark: { scheme: 'dark', colors: darkColors },
  slate: { scheme: 'dark', colors: slateColors },
  light: { scheme: 'light', colors: lightColors },
  moss: { scheme: 'dark', colors: mossColors }
}
