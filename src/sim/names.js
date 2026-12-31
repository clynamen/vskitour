// @ts-check
export const NAME_ADJECTIVES = [
  'Alpine',
  'Bold',
  'Brisk',
  'Calm',
  'Crisp',
  'Daring',
  'Frosty',
  'Glacial',
  'Golden',
  'Icy',
  'Keen',
  'Misty',
  'Nimble',
  'Nordic',
  'Powder',
  'Quiet',
  'Rapid',
  'Silver',
  'Snowy',
  'Steep',
  'Sunny',
  'Swift',
  'Wild',
  'Winter',
]

export const NAME_NOUNS = [
  'Chamois',
  'Couloir',
  'Crest',
  'Eagle',
  'Falcon',
  'Fox',
  'Glacier',
  'Hawk',
  'Ibex',
  'Larch',
  'Lynx',
  'Marmot',
  'Moose',
  'Owl',
  'Peak',
  'Pine',
  'Puma',
  'Raven',
  'Ridge',
  'Skier',
  'Summit',
  'Trail',
  'Wolf',
  'Yeti',
]

export function sanitizePlayerName(value, fallback = '') {
  if (typeof value !== 'string') return fallback
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20)
  return cleaned || fallback
}

export function generateRandomName(random = Math.random) {
  const adj =
    NAME_ADJECTIVES[Math.floor(random() * NAME_ADJECTIVES.length) % NAME_ADJECTIVES.length]
  const noun = NAME_NOUNS[Math.floor(random() * NAME_NOUNS.length) % NAME_NOUNS.length]
  return `${adj} ${noun}`
}
