# Image wall interaction benchmark

From the checkout root, create `.wall-run`, then run the following with dependencies installed. The Rust example seeds two libraries, samples the backend and exports all cards in production browse order. The browser runner opens its own headless Chromium profile inside the workspace, serves the benchmark on loopback, reports its measurements and removes the profile.

~~~powershell
$env:CARGO_BUILD_JOBS = '4'
cargo run --locked --release -p kinshoko-core --example wall_large_library -- .wall-run/cards.json
node benchmarks/wall/run.mjs 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
~~~

The browser uses the shared React masonry wall and a fixed set of 64 small PNG textures. Initial display and pagination measure the first 500 and next 500 cards. Reflow, filtering, order reversal and opening a set run with the full result loaded. Operation latency ends on the second animation frame after the change. The scroll probe samples each lane at a fixed viewport height on 120 frames. The predicted refresh interval is the median observed interval. React Profiler measures render duration in the development build. Heap size is a single sample before forced collection. Browser decode measures waiting for currently mounted images.

Rust measures actual workspace browse queries against SQLite, serialization into JSON and one cold/hot PNG derivative. The large library rows contain synthetic metadata without p32 images. Headless browser frames and backend timings are separate measurements. Neither includes the native application's WebView2 startup or actual Tauri IPC transit.
