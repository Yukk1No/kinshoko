// Compare like-sized runs. A missing operation or ledger has no historical estimate.
function fixtureKey(runtime) {
  const f = runtime.fixture;
  return JSON.stringify([
    runtime.mode, runtime.denseFacts ?? false, runtime.roundsMeasured, f.imageRows,
    f.uniqueImages, f.tagVocabularyPerLibrary, f.crossLibraryDuplicates,
    f.libraries?.map((l) => [l.name, l.images, l.tagFacts, l.ratingFacts]),
  ]);
}

export function compare(before, after) {
  if (!before.runtime || fixtureKey(before.runtime) !== fixtureKey(after.runtime)) {
    throw new Error("The runs must have matching fixtures, densities and measured round counts");
  }
  const operations = Object.entries(after.runtime.operations).map(([name, current]) => {
    const old = before.runtime.operations[name];
    const base = old?.medianMs;
    const next = current.medianMs;
    return {
      name, beforeMs: base ?? null, afterMs: next, beforeP95Ms: old?.p95Ms ?? null,
      afterP95Ms: current.p95Ms, beforeBytes: old?.outputBytes ?? null, afterBytes: current.outputBytes,
      speedup: base > 0 && next > 0 ? base / next : null,
      latencyReductionPct: base > 0 && next != null ? 100 * (1 - next / base) : null,
    };
  });
  return { baselineCommit: before.commit ?? null, operations, baselineCode: before.code ?? null };
}

const fmt = (n, digits = 2) => n == null ? "—" : n.toFixed(digits);

export function markdown(journey) {
  const comparison = journey.comparison;
  if (!comparison) throw new Error("--markdown needs --baseline");
  const { fixture, roundsMeasured, operations } = journey.runtime;
  const tagFacts = fixture.libraries?.reduce((sum, lib) => sum + lib.tagFacts, 0);
  const ratingFacts = fixture.libraries?.reduce((sum, lib) =>
    sum + Object.values(lib.ratingFacts).reduce((total, count) => total + count, 0), 0);
  const rows = [
    "## Windows Release application benchmark", "",
    `Before \`${comparison.baselineCommit ?? "raw input"}\` · After \`${journey.commit}\``, "",
    `${fixture.uniqueImages} distinct images, ${fixture.imageRows} library rows, ${roundsMeasured} measured rounds after warm-up.`,
    `Tag facts: ${tagFacts ?? "unknown"}. Rating facts: ${ratingFacts ?? "unknown"}.`,
    "",
    "| Operation | Before median ms | After median ms | Before P95 ms | After P95 ms | Speedup | Latency reduction | Before bytes | After bytes |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const r of comparison.operations) {
    rows.push(`| ${r.name} | ${fmt(r.beforeMs, 3)} | ${fmt(r.afterMs, 3)} | ${fmt(r.beforeP95Ms, 3)} | ${fmt(r.afterP95Ms, 3)} | ${r.speedup == null ? "—" : fmt(r.speedup) + "×"} | ${r.latencyReductionPct == null ? "—" : fmt(r.latencyReductionPct, 1) + "%"} | ${fmt(r.beforeBytes, 0)} | ${fmt(r.afterBytes, 0)} |`);
  }
  rows.push("", "The legacy frozen screen in the capture_bmp row uses fast PNG. Both encoders receive the same 2560×1440 pixels. Cache reads deliver 64 thumbnails per sample.", "");
  if (operations.frozen_selection) {
    rows.push(`Frozen selection, ${operations.frozen_selection.outputCount} images (HEAD median ms)`, "",
      "| Phase | ms |", "|---|---:|");
    for (const [phase, value] of Object.entries(operations.frozen_selection.phaseMedianMs)) {
      rows.push(`| ${phase} | ${fmt(value, 3)} |`);
    }
  }
  rows.push("", "### Code ledger", "", "| Lines | Before | After | Change |", "|---|---:|---:|---:|");
  const prior = comparison.baselineCode;
  for (const [name, value] of Object.entries({ ...journey.code.buckets, "All tracked text": journey.code.text })) {
    const old = (name === "All tracked text" ? prior?.text : prior?.buckets[name])?.lines;
    rows.push(`| ${name} | ${fmt(old, 0)} | ${value.lines} | ${fmt(old == null ? null : value.lines - old, 0)} |`);
  }
  return rows.join("\n") + "\n";
}
