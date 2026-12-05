// Executed inside the release application's WebView. Finish each action at its visible effect.
export async function wallJourney() {
  performance.setResourceTimingBufferSize(3000);
  const scrollTrace = {frames: []};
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
  const step = async (label, action) => {
    const start = performance.now();
    await action();
    times[label] = performance.now() - start;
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
  const first = await until("decoded wall", cardAtCentre);
  await step("scrollToAnotherDecodedCard", async () => {
    const old = first.dataset.wallItem;
    scrollTrace.start = performance.now();
    scrollTrace.old = old;
    scrollTrace.offset = wall().scrollTop;
    scrollTrace.height = wall().clientHeight;
    scrollTrace.mounted = wall().querySelectorAll("[data-wall-item]").length;
    wall().scrollTop += 3 * wall().clientHeight;
    await until("new decoded card after scrolling", () => {
      const card = cardAtCentre();
      const rect = wall().getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + 0.55 * rect.width, rect.top + 0.55 * rect.height)?.closest("[data-wall-item]");
      const img = hit?.querySelector("img");
      scrollTrace.frames.push({time: performance.now(), hit: hit?.dataset.wallItem, image: img?.currentSrc, loaded: img?.complete, decoded: img?.naturalWidth});
      return wall().scrollTop > 0 && card && card.dataset.wallItem !== old;
    });
    scrollTrace.end = performance.now();
  });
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
  return {times, scrollTrace};
}
