const RULES = [
  ["Entertainment", ["pool table", "ping pong", "board game", "game room", "game", "tv", "sound system", "stereo"]],
  ["Pool & outdoors", ["pool", "bbq", "barbeque", "patio", "balcony", "garden", "outdoor", "backyard", "beach"]],
  ["Kitchen & dining", ["kitchen", "coffee", "oven", "stove", "microwave", "dishwasher", "refrigerator", "freezer", "toaster", "kettle", "blender", "dishes", "cookware", "baking", "wine", "ice maker", "mini fridge", "dining"]],
  ["Beds & baths", ["bed linen", "towel", "shampoo", "conditioner", "body soap", "shower gel", "hair dryer", "bathtub", "essentials", "hangers", "iron", "room-darkening", "pillow", "clothing storage"]],
  ["Family & pets", ["child", "infant", "family", "pet"]],
  ["Parking & around town", ["parking", "museum", "shopping"]],
  ["Home & safety", ["air conditioning", "heating", "internet", "wireless", "washer", "dryer", "smoke", "fire extinguisher", "first aid", "hot water", "private entrance", "single level"]],
];

/**
 * @param {string[]} names
 * @returns {{ name: string, items: string[] }[]}
 */
export function groupAmenities(names) {
  const groups = new Map(RULES.map(([name]) => [name, []]));
  groups.set("More", []);
  const seen = new Set();
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const rule = RULES.find(([, words]) => words.some((word) => key.includes(word)));
    groups.get(rule ? rule[0] : "More").push(name);
  }
  return [...groups.entries()].filter(([, items]) => items.length).map(([name, items]) => ({ name, items }));
}
