// Home's short version of the story: three computed facts, each with a link into the view that shows
// it in full. Every number comes from toys.json (toy-facts.js).
import { facts } from "./toy-facts.js";

/** Fill the #home-facts list and show it. */
export function renderHomeFacts(listElement, toysDocument) {
  const sentences = facts(toysDocument);
  const items = [
    { text: sentences.kinds, href: "#kinds", label: "By kind" },
    { text: sentences.ages, href: "#ages", label: "By age" },
    { text: sentences.products, href: "#every-toy", label: "Every toy" },
  ];
  listElement.replaceChildren(...items.map(({ text, href, label }) => {
    const item = document.createElement("li");
    const sentence = document.createElement("p");
    sentence.textContent = text;
    const link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    item.append(sentence, link);
    return item;
  }));
  listElement.hidden = false;
}
