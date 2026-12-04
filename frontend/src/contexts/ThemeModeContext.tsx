import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import { type PaletteMode } from '@mui/material';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { ThemeModeContext, type ThemeModeContextType } from './ThemeModeContextValue';

const STORAGE_KEY = 'themeMode';

const readStoredMode = (): PaletteMode =>
  localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';

interface ThemeModeProviderProps {
  children: ReactNode;
}

export const ThemeModeProvider: React.FC<ThemeModeProviderProps> = ({ children }) => {
  const { darkMode: isToggleAvailable } = useFeatureFlags();
  const [preferredMode, setPreferredMode] = useState<PaletteMode>(readStoredMode);

  // With the darkMode flag off the app is always light, whatever was saved before.
  const mode: PaletteMode = isToggleAvailable ? preferredMode : 'light';

  const toggleMode = useCallback(() => {
    setPreferredMode((current) => {
      const next = current === 'dark' ? 'light' : 'dark';
      localStorage.setItem(STORAGE_KEY, next);
      return next;
    });
  }, []);

  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode,
          // Dark mode uses lighter tints so primary/secondary text keeps >= 4.5:1 contrast.
          primary: {
            main: mode === 'dark' ? '#90caf9' : '#1976d2',
          },
          secondary: {
            main: mode === 'dark' ? '#f48fb1' : '#dc004e',
          },
        },
      }),
    [mode],
  );

  const value = useMemo<ThemeModeContextType>(
    () => ({ mode, isToggleAvailable, toggleMode }),
    [mode, isToggleAvailable, toggleMode],
  );

  return (
    <ThemeModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ThemeModeContext.Provider>
  );
};
