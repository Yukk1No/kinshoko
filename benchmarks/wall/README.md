# Image wall interaction benchmark

## Density preview on a large wall

Run from the repository root with Node dependencies installed. Set `$browser` to a Chromium executable, `$evidence` to an existing temporary evidence directory, and `$layoutRef` to the baseline Git ref. Run the two commands in sequence. The optional ref supplies `MasonryWall.tsx` and `layout.ts` from the baseline while keeping the harness and dependencies fixed.

~~~powershell
node benchmarks/wall/density.mjs $browser $evidence $layoutRef
node benchmarks/wall/density.mjs $browser $evidence
~~~

The production React bundle mounts 10,000 and 50,000 synthetic cards in a 1,180 × 680 CSS pixel viewport. Each run samples five scroll landings, single selections and 500-card appends at each size, then compares slider previews that keep the column count with previews that change it. `syncP50Ms` and `syncP95Ms` cover the synchronous action and React work. The scroll action is a `scrollTop` write, so its asynchronous rendering is reflected in `frameP*Ms` (time through the second animation frame) and `cardRenders`. `insetCalls` tracks geometry calculations on the 1 in 20 synthetic cards with stack edges. The sampled boxes and total heights in `geometry` can be compared across versions.

This is a component benchmark using synthetic colored cards in one disposable headless browser profile per run. Thumbnail decoding, IPC and the installed application's WebView2 are outside the measurement.

## Full wall benchmark

### Complete Windows interaction and cold process restarts

On a pull request, include both `[wall-benchmark]` and `[wall-journey]` to run the release application on the Windows runner. The artifact contains paired JSON for an installation from before the wall performance work (`7efafa59`), the exact PR base and the PR. Each application starts with an identical restored two-library fixture. The first launch has no workspace index. Three further launches keep each variant's libraries and workspace database, close the application between measurements and start a fresh WebView profile. Variant order rotates across the three restart rounds.

The complete interaction starts at the WebDriver launch request. It waits for a decoded, focusable card, scrolls to a different decoded card, narrows and restores the viewport, applies a literal search and waits for the empty state, clears the search, then presses Ctrl+A and waits for the visible count of 100,000. Compare `elapsedMs` across variants, using the median of the three restarted processes. `ready.launchMs` and the per-action timings identify where a difference occurs. The default native page, selection and thumbnail probes run separately.

The synthetic fixture enables the release application's existing run log. The `startup` object puts its window, library, first-page and thumbnail milestones on the same timeline as WebView navigation, splash exit, keyboard focus and the WebDriver reply. Values are milliseconds since the launch request, except `windowBuildDuration`, which is the measured duration of the window builder. Window construction, navigation and driver negotiation can overlap. The legacy focus endpoint can occur while the splash is still visually fading or opening; `splashExitFinished` records the end of the star animation when available. The artifact contains timings only.

The same artifact includes release-core timings for the PR base and head, using one restored fixture at the same registered paths and a separate compilation directory per revision. The runner checks that all eight serialized first pages have the same SHA-256. The base must sort once per launch. The indexed build must sort once on the initial launch and zero times across the three restarts. To repeat that portion manually, use the existing native fixture generator and run `cargo run --release --locked -p kinshoko-core --example wall_restart -- <fixture>` in each checkout, restoring the original fixture before changing versions.

From the checkout root, create `.wall-run`, then run the following with dependencies installed. The Rust example seeds two libraries, samples the backend and exports all cards in production browse order. The browser runner opens its own headless Chromium profile inside the workspace, serves the benchmark on loopback, reports its measurements and removes the profile.

~~~powershell
$env:CARGO_BUILD_JOBS = '4'
cargo run --locked --release -p kinshoko-core --example wall_large_library -- .wall-run/cards.json
node benchmarks/wall/run.mjs 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
~~~

The runner builds the shared React masonry module with the production React profiling bundle and renders 64 small PNG textures. Initial display and pagination measure the first 500 and next 500 cards. Reflow, filtering, reversing order and opening a set use the full result. Operation latency ends on the second animation frame after the change. The scroll probe checks each lane at a fixed viewport height on 120 frames. It estimates missed refreshes from the median frame interval. The React Profiler records component render time. Heap size samples live JavaScript allocations without forcing collection. Browser decode measures the wait for currently mounted images. The layout probe also measures five width changes directly in the geometry module.

Rust measures actual workspace browse queries against SQLite, serialization into JSON and one cold/hot PNG derivative. The large library rows contain synthetic metadata without p32 images. Headless browser frames and backend timings are separate measurements. Neither includes the native application's WebView2 startup or actual Tauri IPC transit.

## Native Windows comparison

The optional CI benchmark runs when a pull request description includes `[wall-benchmark]`. The Windows application job runs the latest successful main installer from an ancestor of the PR base and the freshly built executable on the same runner. It restores the entire seeded directory at the same path between versions, including the library registry, and uses a fresh WebView profile each time. The Actions step summary identifies the baseline commit. The `wall-benchmark-*` artifact contains the per-version JSON measurements.

For a manual run in an isolated Windows session, with tauri-driver on PATH and a matching Edge WebDriver installed, create the fixture and pass both application paths to the native probe. The application uses a single-instance lock, so use a session dedicated to the benchmark.

~~~powershell
cargo run --locked --release -p kinshoko-core --example wall_large_library -- --native-fixture .wall-run/fixture
node benchmarks/wall/native.mjs path/to/baseline/kinshoko.exe target/release/kinshoko.exe path/to/msedgedriver.exe .wall-run/fixture
~~~

Both versions see the same 105,000 source rows and 100,000 synthetic byte identities. The native variant uses 16 PNG textures in different aspect ratios and seeded p32 previews. The startup clock stops when a decoded card passes a hit test and takes keyboard focus. The launch measurement starts before the WebDriver session request and includes driver overhead. Scroll checks the middle scan line for mounted cards with a decoded image or a preview. The thumbnail probe decodes the same previously unseen tile twice with distinct browser URLs to isolate cold derivation and the disk hit. Command timings include the Tauri round trip and WebView deserialization. Byte counts are the UTF-8 JSON representations of the replies.
