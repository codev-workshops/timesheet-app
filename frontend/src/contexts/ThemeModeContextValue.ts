import { createContext } from 'react';
import { type PaletteMode } from '@mui/material';

export interface ThemeModeContextType {
  mode: PaletteMode;
  isToggleAvailable: boolean;
  toggleMode: () => void;
}

export const ThemeModeContext = createContext<ThemeModeContextType | undefined>(undefined);
