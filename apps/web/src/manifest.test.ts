import { expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import manifestText from '../public/manifest.webmanifest?raw';
import { strings } from './text/strings.ts';
import { theme } from './ui/theme.ts';

const manifest = JSON.parse(manifestText) as Record<string, unknown>;
const page = new DOMParser().parseFromString(indexHtml, 'text/html');
const meta = (name: string) =>
  page.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined;

it('installs as a full-screen app in Hebrew, with the names of the app', () => {
  expect(manifest).toMatchObject({
    name: strings.appTitle,
    short_name: strings.appShortName,
    lang: 'he',
    dir: 'rtl',
    display: 'standalone',
  });
  expect(meta('apple-mobile-web-app-title')).toBe(strings.appShortName);
});

it('has the color of the title bar', () => {
  expect(manifest['theme_color']).toBe(theme.palette.primary.main);
  expect(meta('theme-color')).toBe(theme.palette.primary.main);
});
