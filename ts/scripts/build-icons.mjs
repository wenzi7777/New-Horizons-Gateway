#!/usr/bin/env node
// NH Studio / NH Pocket app icons. The artwork itself lives in
// packages/ui-tokens/src/brand.ts (brandIconShapes), which the About pages
// draw too; this script only renders it to every file under
// New-Horizons-Studio/brand/, so the platforms cannot drift apart:
//
//   brand/svg/        master SVGs (square full-bleed + rounded), favicons
//   brand/png/        1024 masters and the download-page sizes
//   brand/android/    NH Pocket adaptive icon layers (foreground, background,
//                     monochrome) + legacy icon, for Expo's app.json
//   brand/macos/      nh-studio.icns (Big Sur grid: 824 px body on 1024)
//   brand/windows/    nh-studio.ico (16-256, PNG-compressed entries), the
//                     installer wizard sidebar/header BMPs
//   brand/files/      the NH App file icons Studio registers (.nhs source,
//                     .nha package): svg, 1024 png, .icns and .ico each
//   brand/beta/       the same set with the BETA strip, for vX.Y.Z-beta.N
//                     builds (Studio's electron-builder.config.cjs and
//                     Pocket's app.config.js pick it from the version)
//
// Run from ts/: node scripts/build-icons.mjs   (needs macOS iconutil for .icns,
// and Node 22.18+ to import brand.ts directly). It also writes the copies the
// apps bundle (Studio renderer mark + tray icon, Pocket assets).

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Resvg } from '@resvg/resvg-js';

import { brandIconShapes, fileIconShapes } from '../packages/ui-tokens/src/brand.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../brand');

function scene(name, { small = false, parts = 'all', mono = null, beta = false } = {}) {
  return paths(brandIconShapes(name, { small, parts, mono, beta }));
}

function paths(shapes) {
  return shapes
    .map((s) =>
      s.stroke
        ? `<path d="${s.d}" fill="none" stroke="${s.stroke}" stroke-width="${s.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${s.opacity !== undefined ? ` opacity="${s.opacity}"` : ''}/>`
        : `<path d="${s.d}" fill="${s.fill}"${s.fillRule ? ` fill-rule="${s.fillRule}"` : ''}${s.opacity !== undefined ? ` opacity="${s.opacity}"` : ''}/>`,
    )
    .join('\n    ');
}

/** A whole SVG document. `frame`: 'square' full-bleed, 'rounded' (rx 22%), or a custom inset. */
function svg(paletteName, { canvas = 100, inset = 0, radius = null, small = false, parts = 'all', mono = null, beta = false, title } = {}) {
  const body = canvas - inset * 2;
  const scale = body / 100;
  const clip =
    radius === null
      ? `<rect x="${inset}" y="${inset}" width="${body}" height="${body}"/>`
      : `<rect x="${inset}" y="${inset}" width="${body}" height="${body}" rx="${radius}"/>`;
  const clipFrame = parts === 'all' || radius !== null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${canvas} ${canvas}" width="${canvas}" height="${canvas}">
  <title>${title ?? (paletteName === 'studio' ? 'NH Studio' : 'NH Pocket')}${beta ? ' Beta' : ''}</title>
  <defs><clipPath id="frame">${clip}</clipPath></defs>
  <g${clipFrame ? ' clip-path="url(#frame)"' : ''}>
    <g transform="translate(${inset} ${inset}) scale(${scale})">
    ${scene(paletteName, { small, parts, mono, beta })}
    </g>
  </g>
</svg>
`;
}

function png(svgText, size) {
  return new Resvg(svgText, { fitTo: { mode: 'width', value: size }, background: 'rgba(0,0,0,0)' }).render().asPng();
}

function write(rel, data) {
  const file = join(OUT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  return file;
}

/** ICO with PNG-compressed entries (Windows Vista+). */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, at);
    header.writeUInt8(size >= 256 ? 0 : size, at + 1);
    header.writeUInt8(0, at + 2);
    header.writeUInt8(0, at + 3);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => Buffer.from(image.data))]);
}

const smallAt = (size) => size <= 32;

// Web: the download page favicon and touch icon (Studio is the product mark).
write('svg/favicon.svg', svg('studio', { radius: 22, small: true }));
write('png/apple-touch-icon.png', png(svg('studio'), 180));

// NH Pocket on Android: adaptive layers are 108 dp; the inner 72 dp is what
// every launcher mask shows, so the 100-unit scene goes into the centre 72.
const adaptive = { canvas: 108, inset: 18 };
let icnsWritten = 0;

// Everything a release installs, twice: the plain set, and under beta/ the
// same set with the BETA strip.
for (const beta of [false, true]) {
  const B = beta ? 'beta/' : '';
  for (const name of ['studio', 'pocket']) {
    const id = `nh-${name}`;
    // Masters.
    write(B + `svg/${id}.svg`, svg(name, { beta }));
    write(B + `svg/${id}-rounded.svg`, svg(name, { beta, radius: 22 }));
    write(B + `svg/${id}-small.svg`, svg(name, { beta, radius: 22, small: true }));
    write(B + `png/${id}-1024.png`, png(svg(name, { beta }), 1024));
    for (const size of [512, 256, 128, 64]) write(B + `png/${id}-rounded-${size}.png`, png(svg(name, { beta, radius: 22 }), size));
    for (const size of [32, 16]) write(B + `png/${id}-rounded-${size}.png`, png(svg(name, { beta, radius: 22, small: true }), size));
  }

  write(B + 'android/pocket-icon.png', png(svg('pocket', { beta }), 1024));
  write(B + 'android/pocket-adaptive-background.png', png(svg('pocket', { beta, ...adaptive, parts: 'background' }), 1024));
  write(B + 'android/pocket-adaptive-foreground.png', png(svg('pocket', { beta, ...adaptive, parts: 'foreground' }), 1024));
  write(B + 'android/pocket-adaptive-monochrome.png', png(svg('pocket', { beta, ...adaptive, parts: 'foreground', mono: '#ffffff' }), 1024));

  // NH Studio on macOS: Big Sur grid, 824 px body (rx 185) centred on 1024.
  const iconset = mkdtempSync(join(tmpdir(), 'nh-studio-'));
  const iconsetDir = join(iconset, 'nh-studio.iconset');
  mkdirSync(iconsetDir);
  const mac = (size) => {
    const small = size <= 32;
    return png(svg('studio', { beta, canvas: 1024, inset: 100, radius: 185, small }), size);
  };
  for (const [base, scales] of [[16, [1, 2]], [32, [1, 2]], [128, [1, 2]], [256, [1, 2]], [512, [1, 2]]]) {
    for (const s of scales) {
      writeFileSync(join(iconsetDir, `icon_${base}x${base}${s === 2 ? '@2x' : ''}.png`), mac(base * s));
    }
  }
  write(B + 'macos/nh-studio-1024.png', mac(1024));
  try {
    mkdirSync(join(OUT, B, 'macos'), { recursive: true });
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', join(OUT, B, 'macos/nh-studio.icns')]);
    icnsWritten += 1;
  } catch (error) {
    console.warn(`iconutil unavailable (${error.message}); skipped ${B}nh-studio.icns`);
  } finally {
    rmSync(iconset, { recursive: true, force: true });
  }

  // NH Studio on Windows: rounded square, full canvas.
  const winSizes = [16, 24, 32, 48, 64, 128, 256];
  write(
    B + 'windows/nh-studio.ico',
    ico(winSizes.map((size) => ({ size, data: png(svg('studio', { beta, radius: 22, small: smallAt(size) }), size) }))),
  );
}

/** 24-bit BMP (what the NSIS wizard pages take) of an opaque SVG. */
function bmp(svgText) {
  const image = new Resvg(svgText).render();
  const { width, height } = image;
  const rgba = image.pixels;
  const stride = (width * 3 + 3) & ~3;
  const out = Buffer.alloc(54 + stride * height);
  out.write('BM', 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(stride * height, 34);
  for (let y = 0; y < height; y++) {
    const row = 54 + (height - 1 - y) * stride;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      out[row + x * 3] = rgba[i + 2];
      out[row + x * 3 + 1] = rgba[i + 1];
      out[row + x * 3 + 2] = rgba[i];
    }
  }
  return out;
}

// NH Studio's Windows installer wizard (electron-builder nsis): the welcome /
// finish sidebar (164x314: the Studio scene at the bottom, its sky above) and
// the page header (150x57: the rounded icon on the right, on white; beta/
// has its own header, the sidebar is shared).
const studioSky = brandIconShapes('studio', { parts: 'background' })[0].fill;
write(
  'windows/installer-sidebar.bmp',
  bmp(`<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
  <rect width="164" height="314" fill="${studioSky}"/>
  <defs><clipPath id="c"><rect width="164" height="314"/></clipPath></defs>
  <g clip-path="url(#c)"><g transform="translate(0 150) scale(1.64)">
    ${scene('studio')}
  </g></g>
</svg>`),
);
for (const beta of [false, true]) {
  write(
    `${beta ? 'beta/' : ''}windows/installer-header.bmp`,
    bmp(`<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57" viewBox="0 0 150 57">
  <rect width="150" height="57" fill="#ffffff"/>
  <defs><clipPath id="c"><rect x="99" y="6.5" width="44" height="44" rx="9.68"/></clipPath></defs>
  <g clip-path="url(#c)"><g transform="translate(99 6.5) scale(0.44)">
    ${scene('studio', { beta })}
  </g></g>
</svg>`),
  );
}

// The copies the apps bundle themselves (written here so they cannot go
// stale): Studio's sidebar/splash mark and tray icon, Pocket's launcher icons.
const APPS = resolve(here, '../apps');
const appCopy = (rel, data) => {
  const file = join(APPS, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
};
appCopy('studio/src/renderer/assets/nh-studio-rounded.svg', svg('studio', { radius: 22 }));
appCopy('studio/public/tray-icon.png', png(svg('studio', { radius: 22, small: true }), 32));
appCopy('pocket/assets/icon.png', png(svg('pocket'), 1024));
appCopy('pocket/assets/android-icon-background.png', png(svg('pocket', { ...adaptive, parts: 'background' }), 1024));
appCopy('pocket/assets/android-icon-foreground.png', png(svg('pocket', { ...adaptive, parts: 'foreground' }), 1024));
appCopy('pocket/assets/android-icon-monochrome.png', png(svg('pocket', { ...adaptive, parts: 'foreground', mono: '#ffffff' }), 1024));
appCopy('pocket/assets/splash-icon.png', png(svg('pocket', { radius: 22 }), 1024));
appCopy('pocket/assets/favicon.png', png(svg('pocket', { radius: 22, small: true }), 48));
// Beta APKs (app.config.js swaps these in for a -beta.N version); the
// adaptive background is the plain one.
appCopy('pocket/assets/beta/icon.png', png(svg('pocket', { beta: true }), 1024));
appCopy('pocket/assets/beta/android-icon-foreground.png', png(svg('pocket', { ...adaptive, parts: 'foreground', beta: true }), 1024));
appCopy('pocket/assets/beta/android-icon-monochrome.png', png(svg('pocket', { ...adaptive, parts: 'foreground', mono: '#ffffff', beta: true }), 1024));

// NH App files (Studio's fileAssociations): transparent around the shape,
// which already leaves the margins a document icon wants.
const fileSvg = (kind, size, small) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}">
  <title>.${kind}</title>
  ${paths(fileIconShapes(kind, { small }))}
</svg>
`;
for (const kind of ['nhs', 'nha']) {
  write(`files/${kind}.svg`, fileSvg(kind, 100, false));
  write(`files/${kind}-1024.png`, png(fileSvg(kind, 100, false), 1024));
  write(`files/${kind}.ico`, ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png(fileSvg(kind, 100, smallAt(size)), size) }))));
  const iconset = mkdtempSync(join(tmpdir(), `nh-${kind}-`));
  const iconsetDir = join(iconset, `${kind}.iconset`);
  mkdirSync(iconsetDir);
  for (const base of [16, 32, 128, 256, 512]) {
    for (const s of [1, 2]) writeFileSync(join(iconsetDir, `icon_${base}x${base}${s === 2 ? '@2x' : ''}.png`), png(fileSvg(kind, 100, base * s <= 32), base * s));
  }
  try {
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', join(OUT, `files/${kind}.icns`)]);
  } catch (error) {
    console.warn(`iconutil unavailable (${error.message}); skipped files/${kind}.icns`);
  } finally {
    rmSync(iconset, { recursive: true, force: true });
  }
}

console.log(`icons written to ${OUT}${icnsWritten ? '' : ' (no .icns)'} and the apps' bundled copies`);
