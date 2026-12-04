import React, { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
import { ColorModeContext, type ColorMode, type ColorModeContextType } from './ColorModeContextValue';

const STORAGE_KEY = 'colorMode';

const readStoredMode = (): ColorMode =>
  localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';

interface ColorModeProviderProps {
  children: ReactNode;
}

export const ColorModeProvider: React.FC<ColorModeProviderProps> = ({ children }) => {
  const { isEnabled } = useFeatureFlags();
  const isToggleEnabled = isEnabled('darkMode');
  const [preferredMode, setPreferredMode] = useState<ColorMode>(readStoredMode);

  // With the flag off the app always renders light, whatever was stored earlier.
  const mode: ColorMode = isToggleEnabled ? preferredMode : 'light';

  const toggleColorMode = useCallback(() => {
    setPreferredMode((current) => {
      const next: ColorMode = current === 'dark' ? 'light' : 'dark';
      localStorage.setItem(STORAGE_KEY, next);
      return next;
    });
  }, []);

  const theme = useMemo(
    () =>
      createTheme({
        palette: {
          mode,
          primary: { main: '#1976d2' },
          secondary: { main: '#dc004e' },
        },
      }),
    [mode]
  );

  const value = useMemo<ColorModeContextType>(
    () => ({ mode, isToggleEnabled, toggleColorMode }),
    [mode, isToggleEnabled, toggleColorMode]
  );

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
};
