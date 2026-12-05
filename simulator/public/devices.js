export const PROFILES = [
  { id: 'round-466', name: 'Round 466×466 (Watch S3 / S4)', width: 466, height: 466, shape: 'circle', type: 'watch', crown: true },
  { id: 'round-480', name: 'Round 480×480 (Watch 2 / S4 Sport)', width: 480, height: 480, shape: 'circle', type: 'watch', crown: true },
  { id: 'rect-432x514', name: 'Rect 432×514 (Vela Emulator)', width: 432, height: 514, shape: 'rect', type: 'watch', crown: true },
  { id: 'rect-390x450', name: 'Rect 390×450 (Redmi Watch 4 / 5)', width: 390, height: 450, shape: 'rect', type: 'watch', crown: true },
  { id: 'rect-336x480', name: 'Rect 336×480 (Smart Band 8 / 9 Pro)', width: 336, height: 480, shape: 'rect', type: 'band', crown: false },
  { id: 'band-212x520', name: 'Band 212×520 (Smart Band 9)', width: 212, height: 520, shape: 'pill', type: 'band', crown: false },
  { id: 'band-192x490', name: 'Band 192×490 (Smart Band 8)', width: 192, height: 490, shape: 'pill', type: 'band', crown: false },
];

export function getProfile(id) {
  return PROFILES.find((profile) => profile.id === id) || PROFILES[0];
}
