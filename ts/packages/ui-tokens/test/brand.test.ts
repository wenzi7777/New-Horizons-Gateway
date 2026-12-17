import { describe, expect, it } from 'vitest';
import { brandIconShapes, type BrandApp } from '../src/brand';

const apps: BrandApp[] = ['studio', 'pocket'];

describe('brandIconShapes', () => {
  it.each(apps)('%s: every path is finite and every shape is painted', (app) => {
    for (const opts of [{}, { small: true }, { parts: 'foreground' as const }, { mono: '#ffffff' }, { beta: true }, { beta: true, small: true }, { beta: true, mono: '#ffffff' }]) {
      for (const s of brandIconShapes(app, opts)) {
        expect(s.d).not.toMatch(/NaN|Infinity/);
        expect(s.fill ?? s.stroke).toBeTruthy();
      }
    }
  });

  it.each(apps)('%s: the adaptive layers split the full icon', (app) => {
    const all = brandIconShapes(app);
    const bg = brandIconShapes(app, { parts: 'background' });
    const fg = brandIconShapes(app, { parts: 'foreground' });
    expect(bg).toHaveLength(1);
    expect(bg.length + fg.length).toBe(all.length);
  });

  it.each(apps)('%s: has a rising body for the About animation, and small drops the details', (app) => {
    expect(brandIconShapes(app).some((s) => s.layer === 'body')).toBe(true);
    expect(brandIconShapes(app, { small: true }).length).toBeLessThan(brandIconShapes(app).length);
  });

  it.each(apps)('%s: beta adds the strip on top (letters only when not small), never to the background layer', (app) => {
    const plain = brandIconShapes(app);
    const beta = brandIconShapes(app, { beta: true });
    expect(beta.slice(0, plain.length)).toEqual(plain);
    expect(beta.slice(plain.length).map((s) => s.layer)).toEqual(['badge', 'badge']);
    expect(brandIconShapes(app, { beta: true, small: true }).filter((s) => s.layer === 'badge')).toHaveLength(1);
    expect(brandIconShapes(app, { beta: true, parts: 'background' })).toEqual(brandIconShapes(app, { parts: 'background' }));
    expect(brandIconShapes(app, { beta: true, parts: 'foreground' }).at(-1)?.layer).toBe('badge');
    expect(brandIconShapes(app, { beta: true, mono: '#fff' }).at(-1)).toMatchObject({ fill: '#fff', fillRule: 'evenodd' });
  });
});
