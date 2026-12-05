# Image wall interaction benchmark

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
