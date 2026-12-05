const DEVICE_PROFILES = [
  { id: 'round-466', name: 'Round 466×466 (Watch S3 / S4)', width: 466, height: 466, shape: 'circle', type: 'watch', crown: true, fetchSupported: true, rpkBudgetKB: 1024, memoryBudgetMB: 8, skin: null },
  { id: 'round-480', name: 'Round 480×480 (Watch 2 / S4 Sport)', width: 480, height: 480, shape: 'circle', type: 'watch', crown: true, fetchSupported: true, rpkBudgetKB: 1024, memoryBudgetMB: 8, skin: null },
  { id: 'rect-432x514', name: 'Rect 432×514 (Vela Emulator)', width: 432, height: 514, shape: 'rect', type: 'watch', crown: true, fetchSupported: true, rpkBudgetKB: 1024, memoryBudgetMB: 8, skin: 'redmi_watch' },
  { id: 'rect-390x450', name: 'Rect 390×450 (Redmi Watch 4 / 5)', width: 390, height: 450, shape: 'rect', type: 'watch', crown: true, fetchSupported: false, fetchNote: 'Redmi Watch 4 does not support @system.fetch (Redmi Watch 5+ does)', rpkBudgetKB: 1024, memoryBudgetMB: 8, skin: 'redmi_watch' },
  { id: 'rect-336x480', name: 'Rect 336×480 (Smart Band 8 / 9 Pro)', width: 336, height: 480, shape: 'rect', type: 'band', crown: false, fetchSupported: false, rpkBudgetKB: 512, memoryBudgetMB: 6, skin: null },
  { id: 'band-212x520', name: 'Band 212×520 (Smart Band 9)', width: 212, height: 520, shape: 'pill', type: 'band', crown: false, fetchSupported: false, rpkBudgetKB: 512, memoryBudgetMB: 6, skin: null },
  { id: 'band-192x490', name: 'Band 192×490 (Smart Band 8)', width: 192, height: 490, shape: 'pill', type: 'band', crown: false, fetchSupported: false, rpkBudgetKB: 512, memoryBudgetMB: 6, skin: null },
];

function getDeviceProfile(id) {
  return DEVICE_PROFILES.find((profile) => profile.id === String(id).toLowerCase()) ?? null;
}

function listDeviceProfiles() {
  return DEVICE_PROFILES.slice();
}

function formatDeviceTable(profiles = DEVICE_PROFILES) {
  const rows = [
    ['ID', 'Name', 'Size', 'Shape', 'Crown', 'Fetch', 'Budget'],
    ...profiles.map((profile) => [
      profile.id, profile.name, `${profile.width}×${profile.height}`, profile.shape,
      profile.crown ? 'Yes' : 'No', profile.fetchSupported ? 'Yes' : 'No',
      `${profile.rpkBudgetKB} KB RPK / ${profile.memoryBudgetMB} MB RAM`,
    ]),
  ];
  const widths = rows[0].map((_, index) => Math.max(...rows.map((row) => row[index].length)));
  return rows.map((row) => row.map((cell, index) => cell.padEnd(widths[index])).join('  ').trimEnd()).join('\n');
}

function checkDeviceCompatibility(manifest, profile) {
  const warnings = [];
  if (profile.fetchSupported === false && manifest.features?.some((feature) => (feature?.name ?? feature) === 'system.fetch')) {
    warnings.push(profile.fetchNote ?? `${profile.name} does not support @system.fetch`);
  }
  const types = manifest.deviceTypeList;
  if (types?.length && !types.includes(profile.type)) {
    warnings.push(`Manifest deviceTypeList does not include "${profile.type}" for ${profile.name}`);
  }
  const width = manifest.config?.designWidth;
  // Allow similar design widths, such as 466 and 480, without warning.
  if (width > 0 && Math.abs(width - profile.width) > profile.width * 0.1) {
    warnings.push(`Manifest designWidth ${width} differs from the ${profile.width}px screen on ${profile.name}`);
  }
  return { compatible: warnings.length === 0, warnings };
}

module.exports = { DEVICE_PROFILES, getDeviceProfile, listDeviceProfiles, formatDeviceTable, checkDeviceCompatibility };
