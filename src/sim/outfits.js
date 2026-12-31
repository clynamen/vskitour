// @ts-check
// The same compact appearance ID travels with the player's multiplayer pose.
// Each jacket pattern and colourway is available on either rig.
export const outfits = [
  // name, shell, contrasting panel, pants, pack, helmet, hardware, panel cut
  ['Ember', 0xda541f, 0x92371e, 0x344256, 0x245e68, 0xf5ebd7, 0xffac29, 0],
  ['Glacier', 0x138faa, 0x143a5e, 0x222f46, 0xca482b, 0xf4f3e8, 0xffbf50, 1],
  ['Citrus', 0xf3b12c, 0x254751, 0x28444c, 0x28405d, 0x273440, 0xfe7437, 2],
  ['Spruce', 0x278067, 0x183f40, 0x312f3d, 0xb07439, 0xe5b14d, 0xf5dc83, 1],
  ['Cobalt', 0x3268cf, 0x152d52, 0x253555, 0x168b86, 0x122239, 0xbde748, 0],
  ['Berry', 0xb72652, 0x561f43, 0x302b42, 0x344c65, 0xffe6c6, 0xff944b, 2],
  ['Lichen', 0xadc944, 0x406650, 0x234158, 0x404d60, 0x18443d, 0xffb028, 0],
  ['Amethyst', 0x815bc0, 0x3c2b64, 0x282e48, 0x128684, 0xebe4f9, 0x7ef0cf, 1],
  ['Lava', 0xcd3030, 0x3a3541, 0x293449, 0x373d47, 0x1d2c37, 0xf6c84c, 2],
  ['Arctic', 0xd5e6e2, 0x1c797d, 0x285765, 0xb94829, 0x25505b, 0xfaaa35, 0],
].map(([name, shell, panel, pants, pack, helmet, accent, cut]) => ({
  name,
  shell,
  panel,
  pants,
  pack,
  helmet,
  accent,
  cut,
}))

const portraits = [
  { skin: 0xb57658, hair: 0x643a24 },
  { skin: 0x78462e, hair: 0x261b1c },
  { skin: 0xd59975, hair: 0xbc8141 },
  { skin: 0xae674c, hair: 0x3c2422 },
]
export const looks = outfits.flatMap((outfit, style) =>
  portraits.flatMap((portrait, face) =>
    ['male', 'female'].map((sex, i) => ({
      id: 2 * (style * portraits.length + face) + i,
      sex,
      style,
      face,
      outfit,
      portrait,
    })),
  ),
)

// Deal outfits without replacement so the player and nearby NPCs stand out.
export function partyLooks(count, random = Math.random) {
  const pool = []
  return Array.from({ length: count }, () => {
    if (!pool.length) pool.push(...outfits.keys())
    const [style] = pool.splice(Math.floor(random() * pool.length), 1)
    const face = Math.floor(random() * portraits.length)
    return looks[2 * (style * portraits.length + face) + (random() < 0.5 ? 0 : 1)]
  })
}
