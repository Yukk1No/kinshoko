# Image wall interaction benchmark

From the checkout root, create `.wall-run`, then run the following with dependencies installed. The Rust example seeds two libraries, samples the backend and exports all cards in production browse order. The browser runner opens its own headless Chromium profile inside the workspace, serves the benchmark on loopback, reports its measurements and removes the profile.

~~~powershell
$env:CARGO_BUILD_JOBS = '4'
cargo run --locked --release -p kinshoko-core --example wall_large_library -- .wall-run/cards.json
node benchmarks/wall/run.mjs 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
~~~

The runner builds the shared React masonry module with the production React profiling bundle and renders 64 small PNG textures. Initial display and pagination measure the first 500 and next 500 cards. Reflow, filtering, reversing order and opening a set use the full result. Operation latency ends on the second animation frame after the change. The scroll probe checks each lane at a fixed viewport height on 120 frames. It estimates missed refreshes from the median frame interval. The React Profiler records component render time. Heap size samples live JavaScript allocations without forcing collection. Browser decode measures the wait for currently mounted images. The layout probe also measures five width changes directly in the geometry module.

Rust measures actual workspace browse queries against SQLite, serialization into JSON and one cold/hot PNG derivative. The large library rows contain synthetic metadata without p32 images. Headless browser frames and backend timings are separate measurements. Neither includes the native application's WebView2 startup or actual Tauri IPC transit.
