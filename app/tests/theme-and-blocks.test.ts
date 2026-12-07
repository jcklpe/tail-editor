// Tests for repeater, collection, custom block contracts, and tail-editor-theme application.
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cli, fixturesDir } from './cli';
import { filterKinds, turnIntoContract } from '../src/blocks';
import type { SiteBlockContract } from '../src/backend';
import { applyLocal, type Graph, type Op } from '../src/graph';
import { BUNDLED_THEME, applyTheme, loadCustomThemeJson, resetCustomTheme, themeState } from '../src/theme';

const dir = mkdtempSync(path.join(tmpdir(), 'tailless-theme-blocks-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function freshDoc() {
  const file = path.join(dir, `doc-${Math.random().toString(16).slice(2)}.json`);
  copyFileSync(path.join(fixturesDir, 'skonk-works-e879e84fec25.json'), file);
  return file;
}
const read = (file: string): Graph => JSON.parse(cli(['read', file])).graph;
const apply = (file: string, ops: Op[]) => cli(['apply', file, '-'], JSON.stringify(ops));

const testimonialContract: SiteBlockContract = {
  schema: 'site-theme/0.1',
  type: 'block',
  name: 'testimonial',
  label: 'Testimonial',
  hint: 'Client quote with attribution',
  fields: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'role', label: 'Role', type: 'text' },
    { key: 'link', label: 'Link', type: 'link' },
  ],
  children: ['paragraph'],
};

describe('custom block contracts & slash menu', () => {
  it('lists repeater, collection, and custom contracts in filterKinds', () => {
    const all = filterKinds('', [testimonialContract]);
    expect(all.some((item) => item.kind === 'repeater')).toBe(true);
    expect(all.some((item) => item.kind === 'collection')).toBe(true);
    expect(all.some((item) => item.kind === 'contract:testimonial')).toBe(true);
    const filtered = filterKinds('testi', [testimonialContract]);
    expect(filtered.map((item) => item.kind)).toEqual(['contract:testimonial']);
  });

  it('inserts a custom contract group and validates in tailless-store', () => {
    const file = freshDoc();
    const before = read(file);
    const p = before.doc.children.find((id) => before.nodes[id]!.type === 'paragraph')!;
    const conv = turnIntoContract(before, p, testimonialContract, []);
    expect(conv).toBeDefined();
    apply(file, conv!.ops);
    const after = read(file);
    expect(applyLocal(before, conv!.ops)).toEqual(after);
    const inserted = Object.values(after.nodes).find((n) => n.contract === 'testimonial');
    expect(inserted?.type).toBe('group');
    expect(inserted?.children?.length).toBe(1);
  });
});

describe('tail-editor theme loader', () => {
  it('applies bundled light/dark CSS tokens and supports custom theme JSON overrides', () => {
    applyTheme(BUNDLED_THEME, 'light');
    expect(document.documentElement.style.getPropertyValue('--paper')).toBe('#fefcf9');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#2657eb');

    applyTheme(BUNDLED_THEME, 'dark');
    expect(document.documentElement.style.getPropertyValue('--paper')).toBe('#12152a');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#7c9cff');

    const custom = {
      ...BUNDLED_THEME,
      id: 'high-contrast-test',
      name: 'High Contrast Test',
      variants: {
        light: { ...BUNDLED_THEME.variants.light, accent: '#003399' },
        dark: { ...BUNDLED_THEME.variants.dark, accent: '#aaccff' },
      },
    };
    loadCustomThemeJson(JSON.stringify(custom));
    expect(themeState.isCustom).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#aaccff');

    resetCustomTheme();
    expect(themeState.isCustom).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#7c9cff');
  });
});
