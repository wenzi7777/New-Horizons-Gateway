// Config plugin of the nh-gateway-native module: lets Android offer NH Pocket
// when an NHOS board is plugged in (USB_DEVICE_ATTACHED on the main activity,
// filtered by res/xml/nh_usb_device_filter.xml in this module). Choosing
// "always" there also grants the USB permission, so no dialog each time.
const { withAndroidManifest } = require('expo/config-plugins');

const ACTION = 'android.hardware.usb.action.USB_DEVICE_ATTACHED';

module.exports = function withNhUsbAttach(config) {
  return withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    const activity = app?.activity?.find((a) => a.$['android:name'] === '.MainActivity');
    if (!activity) return cfg;
    activity['intent-filter'] = activity['intent-filter'] ?? [];
    const has = activity['intent-filter'].some((f) => (f.action ?? []).some((a) => a.$['android:name'] === ACTION));
    if (!has) activity['intent-filter'].push({ action: [{ $: { 'android:name': ACTION } }] });
    activity['meta-data'] = (activity['meta-data'] ?? []).filter((m) => m.$['android:name'] !== ACTION);
    activity['meta-data'].push({ $: { 'android:name': ACTION, 'android:resource': '@xml/nh_usb_device_filter' } });
    return cfg;
  });
};
