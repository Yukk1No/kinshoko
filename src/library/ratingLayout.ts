export function fitRatingLayout(row: HTMLElement) {
  const title = row.querySelector("dt");
  const track = row.querySelector<HTMLElement>(".insp-rate");
  const table = row.parentElement;
  if (!title || !track || !table) return;

  const gap = Number.parseFloat(getComputedStyle(table).columnGap);
  const width = row.getBoundingClientRect().width;
  const beside = width - title.getBoundingClientRect().width - gap;
  const previous = track.style.inlineSize;
  track.style.inlineSize = "max-content";
  const singleLine = track.getBoundingClientRect().width;
  track.style.inlineSize = "min-content";
  const minimum = track.getBoundingClientRect().width;
  track.style.inlineSize = previous;
  row.toggleAttribute("data-stacked", minimum > beside || (singleLine > beside && singleLine <= width));
}

export function observeRatingLayout(row: HTMLElement) {
  const sync = () => fitRatingLayout(row);
  const body = row.closest(".insp-body");
  const title = row.querySelector("dt");
  const fonts = row.ownerDocument.fonts;
  const observer = new ResizeObserver(sync);
  if (body) observer.observe(body);
  if (title) observer.observe(title);
  fonts?.addEventListener("loadingdone", sync);
  sync();
  return () => {
    observer.disconnect();
    fonts?.removeEventListener("loadingdone", sync);
  };
}
