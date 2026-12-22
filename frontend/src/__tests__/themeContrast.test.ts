import { describe, expect, it } from 'vitest';
import { theme } from '../theme';

type Rgb = [number, number, number];

function parseColor(color: string, background: Rgb = [255, 255, 255]): Rgb {
  const trimmed = color.trim();
  if (trimmed.startsWith('#')) {
    const hex = trimmed.slice(1);
    if (hex.length === 3) {
      return [
        Number.parseInt(hex[0] + hex[0], 16),
        Number.parseInt(hex[1] + hex[1], 16),
        Number.parseInt(hex[2] + hex[2], 16),
      ];
    }
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }

  const rgbaMatch = trimmed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgbaMatch) {
    const r = Number.parseFloat(rgbaMatch[1]);
    const g = Number.parseFloat(rgbaMatch[2]);
    const b = Number.parseFloat(rgbaMatch[3]);
    const a = rgbaMatch[4] !== undefined ? Number.parseFloat(rgbaMatch[4]) : 1;
    // Composite alpha over background
    return [
      Math.round(r * a + background[0] * (1 - a)),
      Math.round(g * a + background[1] * (1 - a)),
      Math.round(b * a + background[2] * (1 - a)),
    ];
  }

  throw new Error(`Unsupported color format: ${color}`);
}

function relativeLuminance([r, g, b]: Rgb): number {
  const toLinear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(foreground: string, background: string): number {
  const bgRgb = parseColor(background);
  const fgRgb = parseColor(foreground, bgRgb);
  const l1 = relativeLuminance(fgRgb);
  const l2 = relativeLuminance(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Theme WCAG AA contrast ratios', () => {
  const white = '#ffffff';
  const defaultBg = theme.palette.background.default;

  it('primary.main meets WCAG AA 4.5:1 against white and default background', () => {
    expect(contrastRatio(theme.palette.primary.main, white)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.palette.primary.main, defaultBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.palette.primary.contrastText, theme.palette.primary.main)).toBeGreaterThanOrEqual(4.5);
  });

  it('secondary.main meets WCAG AA 4.5:1 against white and default background', () => {
    expect(contrastRatio(theme.palette.secondary.main, white)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.palette.secondary.main, defaultBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.palette.secondary.contrastText, theme.palette.secondary.main)).toBeGreaterThanOrEqual(4.5);
  });

  it('semantic palette colors (error, warning, success) meet WCAG AA contrast for text and UI', () => {
    for (const key of ['error', 'warning', 'success'] as const) {
      const token = theme.palette[key];
      expect(
        contrastRatio(token.main, white),
        `${key}.main (${token.main}) vs white`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(token.contrastText, token.main),
        `${key}.contrastText (${token.contrastText}) vs ${key}.main (${token.main})`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('text.primary and text.secondary meet WCAG AA 4.5:1 against default background', () => {
    expect(contrastRatio(theme.palette.text.primary, defaultBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(theme.palette.text.secondary, defaultBg)).toBeGreaterThanOrEqual(4.5);
  });

  it('primary and secondary colors exceed 3:1 large text / UI component threshold', () => {
    expect(contrastRatio(theme.palette.primary.main, white)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(theme.palette.secondary.main, white)).toBeGreaterThanOrEqual(3);
  });
});
