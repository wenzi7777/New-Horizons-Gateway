// electron-builder config: package.json "build", with the icons swapped for
// the BETA-strip set (brand/beta/, from scripts/build-icons.mjs) when the
// version is a vX.Y.Z-beta.N prerelease. The dist:* scripts pass this file.
const { build, version } = require('./package.json');

const beta = /-beta\.\d+$/.test(version);
const toBeta = (path) => (beta && typeof path === 'string' ? path.replace('/brand/', '/brand/beta/') : path);
const BETA_ICONS = ['icon', 'installerIcon', 'uninstallerIcon', 'installerHeader'];

const config = structuredClone(build);
for (const section of [config.mac, config.dmg, config.win, config.nsis, config.linux]) {
  for (const key of BETA_ICONS) if (section && key in section) section[key] = toBeta(section[key]);
}

module.exports = config;
