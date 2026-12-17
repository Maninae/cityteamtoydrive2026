// From toys.json to the numbers and sentences the views show. Pure functions, no DOM.
// - "Counted" toys are those not flagged excludeFromHeadline; every count here adds up to the headline
//   and to the published category and age totals.
// - Every sentence is computed from the data; nothing numeric is hard-coded.

const OLDER_AGE_BANDS = ["9-12", "13+"];
const HEADLINE_ROUNDING = 10;
const SMALL_NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const ALL_AGES = "All ages";
export const UNCATEGORIZED = "Uncategorized";   // listed last; not counted as a "kind" in sentences

/** True when the headline is rounded ("about 140"); the build's label decides, then the document's flag. */
export function isApproximate(headline, label = null) {
  if (label) return /about/i.test(label);
  return Boolean(headline.approx);
}

/** The headline figure: 140 from the label "140" or "about 140", else from { items, approx }. */
export function headlineFigure(headline, label = null) {
  const fromLabel = Number(/\d+/.exec(label || "")?.[0]);
  if (fromLabel) return fromLabel;
  return headline.approx ? Math.round(headline.items / HEADLINE_ROUNDING) * HEADLINE_ROUNDING : headline.items;
}

export const countedToys = (toysDocument) => toysDocument.toys.filter((toy) => !toy.excludeFromHeadline);
const sumQuantity = (toys) => toys.reduce((total, toy) => total + toy.quantity, 0);

/** "Ages 3-5" or "All ages". */
export const ageLabel = (band) => (band === ALL_AGES ? ALL_AGES : `Ages ${band}`);
/** Short column head for the matrix: "3-5", "Any" (for All ages). */
export const ageShort = (band) => (band === ALL_AGES ? "Any" : band);
/** Lowercase slug used in URLs: "Play-Doh and sensory" -> "play-doh-and-sensory" (matches the build's #cat- ids). */
export const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * One group per published category or age band, in the published order:
 * { name, label, items, toys } where toys are all toys of the group (counted first, in toys.json order)
 * and items is the published count.
 */
export function groupsBy(toysDocument, field) {
  const published = field === "category" ? toysDocument.categories : toysDocument.ageBands;
  return published.map((group) => ({
    name: group.name,
    label: field === "category" ? group.name : ageLabel(group.name),
    items: group.items,
    toys: toysDocument.toys.filter((toy) => toy[field] === group.name && !toy.excludeFromHeadline),
  }));
}

/** Kind-by-age counts: { kinds, ages, cell(kind, age) -> { items, toys } }, counted toys only. */
export function kindByAge(toysDocument) {
  const counted = countedToys(toysDocument);
  const cells = new Map();
  for (const toy of counted) {
    const key = `${toy.category}\u0000${toy.ageBand}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(toy);
  }
  const cell = (kind, age) => {
    const toys = cells.get(`${kind}\u0000${age}`) || [];
    return { items: sumQuantity(toys), toys };
  };
  return { kinds: toysDocument.categories, ages: toysDocument.ageBands, cell };
}

/** For one age band, its kinds largest first: [{ name, items }]. */
export function kindMixForAge(toysDocument, band) {
  const matrix = kindByAge(toysDocument);
  return matrix.kinds
    .map((kind) => ({ name: kind.name, items: matrix.cell(kind.name, band).items }))
    .filter((entry) => entry.items > 0)
    .sort((a, b) => b.items - a.items);
}

const ageWords = (band) => (band === "13+" ? "teenagers" : band === ALL_AGES ? "all ages" : `ages ${band.replace("-", " to ")}`);
const numberWord = (n) => SMALL_NUMBER_WORDS[n] ?? String(n);
/** A category name inside a sentence: "arts and crafts", but "STEM and logic" and "Play-Doh" keep their capitals. */
const inSentence = (name) => (/^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name);

/** The computed sentences: { kinds, ages, older, products, productCount }. */
export function facts(toysDocument) {
  const categories = toysDocument.categories;
  const namedKinds = categories.filter((group) => group.name !== UNCATEGORIZED);
  const ages = toysDocument.ageBands;
  const counted = countedToys(toysDocument);
  const total = sumQuantity(counted);
  const [first, second] = categories;
  const older = ages.filter((band) => OLDER_AGE_BANDS.includes(band.name)).reduce((sum, band) => sum + band.items, 0);
  const teens = ages.find((band) => band.name === "13+");
  const babies = ages.find((band) => band.name === "0-2");
  const largestAge = ages.filter((band) => band.name !== ALL_AGES).reduce((a, b) => (b.items > a.items ? b : a));
  const productCount = new Set(counted.map((toy) => toy.id)).size;
  return {
    productCount,
    kinds: `The biggest group is ${inSentence(first.name)}, with ${first.items} toys, followed by ${inSentence(second.name)} with ${second.items}.`
      + ` There are ${namedKinds.length - 2} more kinds after that.`,
    ages: `The largest age group is ${ageWords(largestAge.name)}, with ${largestAge.items} toys.`
      + (teens ? ` There are ${teens.items} for teenagers` + (babies ? ` and ${babies.items} for babies and toddlers.` : ".") : ""),
    older: `${older} of the toys, about ${numberWord(1)} in ${numberWord(Math.round(total / older))}, are for kids 9 and older.`,
    products: `Some toys were given more than once, so there are ${productCount} different toys.`,
  };
}
