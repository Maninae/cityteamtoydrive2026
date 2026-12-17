// From toys.json to the story's tiles and steps: one tile per counted toy, the groupings each step
// shows, and the one sentence each step says (every number computed from the data, none hard-coded).
// - Tiles are the toys not flagged excludeFromHeadline, one per copy, so they add up to the headline
//   and to every published category and age count.
// - The mosaic is ordered by kind (largest kind first), so the first regrouping slides tiles into rows
//   instead of scattering them.

const OLDER_AGE_BANDS = ["9-12", "13+"];
const HEADLINE_ROUNDING = 10;
const SMALL_NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** The rounded headline figure: 140 from { items: 138, approx: true }. Prefers the build's label. */
export function headlineFigure(headline, label = null) {
  const fromLabel = Number(/\d+/.exec(label || "")?.[0]);
  if (fromLabel) return fromLabel;
  return headline.approx ? Math.round(headline.items / HEADLINE_ROUNDING) * HEADLINE_ROUNDING : headline.items;
}

/** One tile per counted item, in category display order, then by toy order in toys.json. */
export function buildTiles(toysDocument) {
  const categoryRank = new Map(toysDocument.categories.map((group, rank) => [group.name, rank]));
  const counted = toysDocument.toys.filter((toy) => !toy.excludeFromHeadline);
  const ordered = counted
    .map((toy, index) => ({ toy, index }))
    .sort((a, b) => (categoryRank.get(a.toy.category) ?? 99) - (categoryRank.get(b.toy.category) ?? 99) || a.index - b.index);
  const tiles = [];
  for (const { toy } of ordered) {
    for (let copy = 0; copy < toy.quantity; copy += 1) tiles.push({ key: `${toy.id}#${copy}`, toy, copy });
  }
  if (tiles.length !== toysDocument.headline.items) {
    console.warn(`tiles (${tiles.length}) differ from the headline count (${toysDocument.headline.items})`);
  }
  return tiles;
}

/** Group tiles by a field, in the order of the published group list; each unit holds one tile. */
function groupTiles(tiles, field, publishedGroups, labelFor) {
  return publishedGroups.map((group) => {
    const members = tiles.filter((tile) => tile.toy[field] === group.name);
    return { key: `${field}:${group.name}`, name: labelFor(group.name), count: members.length, units: members.map((tile) => [tile]) };
  });
}

/** Group tiles by category with each product's copies stacked into one unit. */
function groupProducts(tiles, publishedGroups) {
  return publishedGroups.map((group) => {
    const units = new Map();
    for (const tile of tiles.filter((t) => t.toy.category === group.name)) {
      if (!units.has(tile.toy.id)) units.set(tile.toy.id, []);
      units.get(tile.toy.id).push(tile);
    }
    return { key: `product:${group.name}`, name: group.name, count: units.size, units: [...units.values()] };
  });
}

const ageLabel = (band) => (band === "All ages" ? "All ages" : `Ages ${band}`);
const ageWords = (band) => (band === "13+" ? "teenagers" : band === "All ages" ? "all ages" : `ages ${band.replace("-", " to ")}`);
const sumItems = (groups, names) => groups.filter((g) => names.includes(g.name)).reduce((total, g) => total + g.items, 0);
const numberWord = (n) => SMALL_NUMBER_WORDS[n] ?? String(n);
/** A category name inside a sentence: "arts and crafts", but "STEM and logic" and "Play-Doh" keep their capitals. */
const inSentence = (name) => (/^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name);

/**
 * The story steps, in order: { id, layout: "photo" | "mosaic" | "grouped", groups?, emphasis?, copy }.
 * emphasis is a set of group keys drawn at full strength; the rest are dimmed.
 */
export function buildSteps(toysDocument, tiles) {
  const categories = toysDocument.categories;
  const ages = toysDocument.ageBands;
  const total = tiles.length;
  const [first, second] = categories;
  const older = sumItems(ages, OLDER_AGE_BANDS);
  const teens = ages.find((band) => band.name === "13+");
  const babies = ages.find((band) => band.name === "0-2");
  const largestAge = ages.filter((band) => band.name !== "All ages").reduce((a, b) => (b.items > a.items ? b : a));
  const productCount = new Set(tiles.map((tile) => tile.toy.id)).size;
  const oneIn = Math.round(total / older);

  return [
    { id: "intro", layout: "photo", copy: "" },
    {
      id: "mosaic",
      layout: "mosaic",
      copy: `Each square is a photo of one toy you gave, so there are ${total} squares.`,
    },
    {
      id: "category",
      layout: "grouped",
      groups: groupTiles(tiles, "category", categories, (name) => name),
      copy: `The biggest group is ${inSentence(first.name)}, with ${first.items} toys, followed by ${inSentence(second.name)} with ${second.items}.`
        + ` There are ${categories.length - 2} more kinds after that.`,
    },
    {
      id: "age",
      layout: "grouped",
      groups: groupTiles(tiles, "ageBand", ages, ageLabel),
      copy: `The largest age group is ${ageWords(largestAge.name)}, with ${largestAge.items} toys.`
        + (teens ? ` There are ${teens.items} for teenagers` + (babies ? ` and ${babies.items} for babies and toddlers.` : ".") : ""),
    },
    {
      id: "older",
      layout: "grouped",
      groups: groupTiles(tiles, "ageBand", ages, ageLabel),
      emphasis: new Set(OLDER_AGE_BANDS.map((band) => `ageBand:${band}`)),
      copy: `${older} of the toys, about ${numberWord(1)} in ${numberWord(oneIn)}, are for kids 9 and older.`,
    },
    {
      id: "products",
      layout: "grouped",
      groups: groupProducts(tiles, categories),
      copy: `Some toys were given more than once. With the copies stacked there are ${productCount} different toys, and you can tap any of them for a larger photo.`,
    },
  ];
}
