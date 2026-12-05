// Executed inside the release application's WebView. Finish each action at its visible effect.
export async function wallJourney() {
  const frame = () => new Promise(requestAnimationFrame);
  async function until(label, read) {
    const deadline = performance.now() + 45_000;
    do {
      const value = read();
      if (value) return value;
      await frame();
    } while (performance.now() < deadline);
    throw new Error("Timed out waiting for " + label);
  }
  const times = {};
  const boundaries = {};
  const step = async (label, action) => {
    const start = performance.now();
    boundaries[label] = [start];
    await action();
    const end = performance.now();
    boundaries[label].push(end);
    times[label] = end - start;
  };
  const wall = () => document.querySelector(".wall");
  const cardAtCentre = () => {
    const r = wall()?.getBoundingClientRect();
    if (!r) return null;
    for (const x of [0.38, 0.55, 0.72]) {
      const card = document.elementFromPoint(r.left + x*r.width, r.top + 0.55*r.height)?.closest("[data-wall-item]");
      if (card && Array.from(card.querySelectorAll("img")).some(i => i.complete && i.naturalWidth)) return card;
    }
    return null;
  };
  const geometry = [];
  const scroll = async () => {
    const old = (await until("decoded card before scrolling", cardAtCentre)).dataset.wallItem;
    const from = wall().scrollTop;
    wall().scrollTop += 3 * wall().clientHeight;
    const to = wall().scrollTop;
    const landed = await until("new decoded card after scrolling", () => {
      const card = cardAtCentre();
      return wall().scrollTop > 0 && card && card.dataset.wallItem !== old && card;
    });
    geometry.push({from, to, old, landed: landed.dataset.wallItem, height: wall().clientHeight});
  };
  await until("decoded wall", cardAtCentre);
  await step("scrollToAnotherDecodedCard", scroll);
  if (window.__scrollOnly) return {times, boundaries, geometry};
  await step("narrowAndRestoreViewport", async () => {
    const node = wall();
    const width = node.clientWidth;
    const cardWidth = () => Number.parseFloat(node.querySelector("[data-wall-item]")?.style.width);
    const originalCardWidth = cardWidth();
    const style = node.style.width;
    node.style.width = Math.floor(width * 0.72) + "px";
    await until("relaid narrow cards", () => node.clientWidth < width
      && Math.abs(cardWidth() - originalCardWidth) > 0.1 && cardAtCentre());
    await frame();
    node.style.width = style;
    await until("restored card geometry", () => node.clientWidth === width
      && Math.abs(cardWidth() - originalCardWidth) < 0.1 && cardAtCentre());
    await frame();
  });
  await step("typeAndApplyEmptySearch", async () => {
    const input = document.querySelector(".search-field input");
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "no-matching-label");
    input.dispatchEvent(new Event("input", {bubbles:true}));
    const option = await until("text search candidate", () =>
      Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).find(n => n.textContent.includes("no-matching-label")));
    boundaries.searchCandidate = [performance.now()];
    option.click();
    await until("empty search result", () => document.querySelector(".search-chips .is-condition-action")
      && wall()?.querySelector(".k-empty.is-page") && !wall().querySelector("[data-wall-item]"));
  });
  await step("clearSearchToDecodedCard", async () => {
    const chip = document.querySelector(".search-chips .is-condition-action:not([aria-pressed])");
    chip.click();
    await until("unfiltered decoded wall", cardAtCentre);
  });
  await step("ctrlAToVisibleSelection", async () => {
    const card = cardAtCentre();
    card.focus({preventScroll:true});
    card.dispatchEvent(new KeyboardEvent("keydown", {key:"a", code:"KeyA", ctrlKey:true, bubbles:true, cancelable:true}));
    await until("100,000 selected", () => {
      const count = document.querySelector(".selbar-float [role=toolbar] b");
      return Number((count?.getAttribute("aria-label") ?? count?.textContent ?? "").replace(/\D/g, "")) === 100_000;
    });
  });
  if (window.__scrollAfterSelect) await step("scrollImmediatelyAfterSelection", scroll);
  return {times, boundaries, geometry};
}
