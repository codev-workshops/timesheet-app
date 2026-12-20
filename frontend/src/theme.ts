import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    primary: {
      main: '#1976d2',
    },
    secondary: {
      main: '#dc004e',
    },
    warning: {
      main: '#b25000',
      contrastText: '#ffffff',
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        '@media (prefers-reduced-motion: reduce)': {
          '*, *::before, *::after': {
            animationDuration: '0.01ms !important',
            animationIterationCount: '1 !important',
            transitionDuration: '0.01ms !important',
            scrollBehavior: 'auto !important',
          },
        },
      },
    },
    MuiCircularProgress: {
      styleOverrides: {
        root: {
          '@media (prefers-reduced-motion: reduce)': {
            animation: 'none',
          },
        },
        circle: {
          '@media (prefers-reduced-motion: reduce)': {
            animation: 'none',
          },
        },
      },
    },
  },
});
