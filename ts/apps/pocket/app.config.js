// Expo reads app.json, then this. A vX.Y.Z-beta.N version gets the
// BETA-strip launcher icons (assets/beta/, from scripts/build-icons.mjs);
// the adaptive background is shared.
module.exports = ({ config }) => {
  if (!/-beta\.\d+$/.test(String(config.version))) return config;
  return {
    ...config,
    icon: './assets/beta/icon.png',
    android: {
      ...config.android,
      adaptiveIcon: {
        ...config.android.adaptiveIcon,
        foregroundImage: './assets/beta/android-icon-foreground.png',
        monochromeImage: './assets/beta/android-icon-monochrome.png',
      },
    },
  };
};
