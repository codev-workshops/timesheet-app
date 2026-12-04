import { createContext } from 'react';

export type ColorMode = 'light' | 'dark';

export interface ColorModeContextType {
  mode: ColorMode;
  isToggleEnabled: boolean;
  toggleColorMode: () => void;
}

export const ColorModeContext = createContext<ColorModeContextType | undefined>(undefined);
