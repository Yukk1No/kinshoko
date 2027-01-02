# First-run guide strip on Windows

Compared main dee602e0, #1693 db6d3240 and the approved prototype 0eee949b
(README, DESIGN, REAL-APP §5, guide/flow.ts and host/ui.ts). The maintainer's
close-step decision supersedes the prototype finale.

## Window and cost

Build one small, unowned top-level Tauri WebView on demand. Share the
application WebView2 profile through data_dirs::SharedWebview. Give it its
own entry, label, language seed and minimal capability like the registries
in src/entries/windows.ts and src-tauri/src/shell/window_pages.rs require.
No startup warmup. Destroy it on dismissal. Closing main leaves the strip
at its last position. Only the application decides when to exit, including
#1693's backup-aware Quit path if residency is off. ADR 0004 stays in force.

Reuse desktop/menu.rs and desktop/capture/mod.rs for hidden, undecorated,
shadowless, topmost construction and skip_taskbar. Do not copy their
set_focus. Use focused(false), focusable(false), WS_EX_TOOLWINDOW and
WS_EX_NOACTIVATE, clear WS_EX_APPWINDOW and show with SWP_NOACTIVATE.
desktop/win32 already disables transitions and places an HWND in one
SetWindowPos. Tao can rewrite styles on visibility changes (#275).
Keep Win32 calls in that module. A screen-sized layer risks the occlusion
and fullscreen bugs in ADRs 0011 and 0013.

Use main's outer position and size, its current monitor work area and its
scale. Scale only the strip and margins. Recalculate on move, resize, DPI
change and successful show. Ignore minimized geometry. Reserve room on
initial normal placement where possible. Follow host/ui.ts when dragged
too low or maximized, clamping above the taskbar even if that means overlap.
Don't persist a new window policy.

Synthetic desktop calculation, work area 1920 × 1400, main origin (40,20)
logical relative to work area, height 760 logical, gap 10. All six below
and in bounds. Second origin is physical (-1920,0).

| Scale | Size px | Primary x,y | Left monitor x,y |
| --- | --- | --- | --- |
| 100% | 640 × 108 | 40,790 | -1880,790 |
| 125% | 800 × 135 | 50,988 | -1870,988 |
| 150% | 960 × 162 | 60,1185 | -1860,1185 |

## Notification area

**Words only. No ring around either the icon or the chevron.** Our tray
is registered as main in desktop/tray.rs. Tauri 2.12.1 TrayIcon::rect
returns an optional rectangle. tray-icon 0.25.1 get_tray_rect returns
None for anything except S_OK. Microsoft's
[Shell_NotifyIconGetRect contract](https://learn.microsoft.com/windows/win32/api/shellapi/nf-shellapi-shell_notifyicongetrect)
returns a RECT on success and specifies no overflow membership, visibility
state or chevron bounds. A click location arrives too late. Inferring state
from Explorer internals or rectangle position is unreliable across layouts.

## Real actions

Keep a process-owned snapshot and notify via state-changed. Read it when
attaching and on invalidation. Retain successes independently of the
current step so a later cancel, window recreation or late listener cannot
lose an earlier action. Keep private content out of broadcasts.

| Action | Existing source | Missing differentiation |
| --- | --- | --- |
| Add | library-event taskProgress/taskFinished, task-progress/task-finished topics and import_tasks | save_destination::begin owns the real job before progress (scan precedes progress). Keep busy for outstanding jobs through publication. forward.rs strips success details. Use the visibility-checked receipt, never a toast, generic list change or total. |
| Find | LibraryWorkspace, useSearchTree and useWallResults | Report committed text/condition or color filter and current result readiness, including zero and clear. Only matches count. No global search event. |
| Pick | useWallChoice including frozen selection and viewer | Report selection state separately. Picking early can lead straight to pinning. |
| Pin | wall, frozen actions and viewer converge at pin_reference_here. Native Effect::Shown and Saved exist. desktop://desk-changed and reference-groups are broad invalidations. | Correlate new library pins by ID with a real drag (including group movement). Restores, zoom, automatic layout, clipboard and capture are different. |
| Shot | capture-session targets the overlay. capture-history also changes for other reasons. | Observe finish_capture success (pin versus copy) and accepted cancel_capture by session token. Stale cancellation and failures never complete shot. |
| Stay | lib.rs main Destroyed, both branches of shell::open_main_window. MainWindowActivated includes focus and resize. | Pair actual close then successful show, including tray click, menu and second launch. No credit for initial show, minimize or focus. A future hide path must send the same closed signal. |

## Backend corrections

#1693's AddFirstLibrary, BrowseOrFilterImages, CreateSmartFolder,
TryColorOrVisualSearch and PinReferenceImage are the old syllabus.
Use the prototype wire IDs add, find, pin, shot, stay in that order.
Preserve old/unknown entries, retire the existing-library auto-skip
(an empty library has no pictures), update ts-rs bindings and fixtures.
Keep read_guide and update_guide with complete/skip/close/reopen, the
first-run evidence and explicit Settings submitter. At the point of
teaching close, before asking for X, let the artist choose autostart
and closeToTray. Do not ask at welcome or finale. Skip, close and
background credit never submit settings. If residency is declined,
do not instruct a destructive close as though it would leave pins up.
The interface and policy for presenting those choices are separate work.

## Windows evidence and limits

[Debug probe 3200cc2c, job log](https://github.com/Yukk1No/kinshoko/actions/runs/53225362642/job/164825597378)
on Server 2025, one desktop at 100%, dev.kinshoko.guideprobe, unique
RUNNER_TEMP data root. Two minimal Tauri pages shared one WebView2 data
directory. The temporary workflow and probe are confined to spike history.

- Foreground HWND 0x4006e (main) before and after. Main bottom 419 px,
  strip at (10,419). EXSTYLE 0x08040118 → 0x08000198, including TOPMOST,
  TOOLWINDOW and NOACTIVATE without APPWINDOW. After main.destroy(),
  main absent, IsWindowVisible(guide) = 1 and same flags.
- xcap's monitor.capture_image at (100,449) saw RGBA (255,0,255,255)
  with affinity 0 and (12,12,12,255) with WDA_EXCLUDEFROMCAPTURE (17).
  Both calls succeeded. That proves absence of magenta, not fidelity of
  underlying pixels. For Kinshoko's own capture hide on the UI thread
  before sampling, flush DWM on the grab worker, restore without focus
  when the session returns to idle. This also removes the strip from
  hit testing and reference-source occlusion during selection. Avoid
  excluding the strip from unrelated screen recordings.
- One warm-profile build took 76.0523 ms (builder return, not first paint).
  Probe + all msedgewebview2 processes 7 → 8. Private bytes
  97,087,488 → 126,062,592 (+27.6 MiB), summed working sets
  301,117,440 → 359,305,216 (+55.5 MiB, includes shared pages).
  Single sample with blank pages, no estimate of retained main memory.
  WebView2 logged a Chrome_WidgetWin_0 unregister error at teardown,
  process exited 0.

On the maintainer's Windows 11 PC check actual taskbar and Alt+Tab lists,
keyboard focus, real overflow and promoted icon, mixed-DPI dragging
between physical monitors at 100/125/150%, maximized and short screens,
capture over a known pattern, cancel/retry, and close/reopen with pins.
Compare memory and reopen-to-ready latency for main separately before
reconsidering ADR 0004. Use debug only with a different identifier and
temporary KINSHOKO_DATA_DIR. Record screenshots and a video before merge.

## Integration on the guide branch

The [debug integration run](https://github.com/Yukk1No/kinshoko/actions/runs/53240227053/job/164873526704)
checked out [c3b6bd31](https://github.com/Yukk1No/kinshoko/commit/c3b6bd313c83aa3d8b8a1a277acb976d027c0bed).
Spike [0b464af3](https://github.com/Yukk1No/kinshoko/commit/0b464af323df7e8ab985de281f1cf508acc14878)
injected the driver only into the runner checkout, built the real app
with debug assertions, dev.kinshoko.guidevalidation and a fresh GUID
directory under RUNNER_TEMP for KINSHOKO_DATA_DIR. Windows Server 2025,
one 1024 × 768 display at 100%. The placeholder has no controls or copy.
The two marker colors belong only to this test.

- Before opening the strip, an actual create_library and start_import
  added a temporary PNG. Importing was false after publication, added true
  and imports_finished one. There was no strip until explicitly requested.
- Main stayed foreground (HWND 197086). The unowned strip had EXSTYLE
  0x08000198, dimensions 640 × 108, and was seen by 121 ms with 60 ms
  polling. A second request used the same HWND. An unexpected strip
  resize was corrected. Moving main to (75,35) placed the strip at
  (75,554), 10 px below main's bottom at 544.
- The guide read the earlier import via IPC and set a magenta marker.
  At (175,596) the actual frozen capture contained the original desktop
  RGB (12,12,12) with the strip hidden. The later overlay screenshot
  showed (9,9,9) after dimming. Cancel restored the marker without
  activation. A guide-activity invalidation and reread turned it cyan.
- Closing main destroyed its WebView. The strip remained visible in
  place. A second capture while main was gone ignored the first token's
  cancellation, pinned the new selection and restored the strip. Reopening
  through open_main_window recorded stay. On the live wall a filename
  search matched, Space selected the card, P opened a reference, and
  mouse messages to that reference's own native window moved it from
  x = 391 to 464. All five actions were credited despite the order.
  Dismissing the strip removed it. The process exited 0 with the same
  WebView2 unregister message as the earlier probe.
- The [review ZIP](https://github.com/Yukk1No/kinshoko/actions/runs/53240227053/artifacts/18443195011)
  expires 2027-01-16 UTC. [Artifact verification](https://github.com/Yukk1No/kinshoko/actions/runs/53241202818/job/164876663926)
  decoded all 15 PNGs and 46 GIF frames (900 × 675). Four frames had
  the magenta marker and three had cyan. The original pixel returned on
  dismissal. This is a sampled recording, unsuitable for timing.

A separate sweep of the production placement functions covered 64,800
synthetic layouts. For each scale, eight work sizes, six origins
(including left and above), six vertical positions, five horizontal
positions and five main heights exercised normal, maximized and initial
reserved placement. All stayed in the work area. Of 21,600 initial
placements, 14,400 fit the full gap and 7,200 required clamping because
even the minimum main height would not leave enough room. Physical
multi-monitor movement, Explorer UI and the maintainer's latency and
memory measurements remain open as described above.

## First close after #1694

Merged main b1cc75d4 into the onboarding shell (cd72d625) and brought
that base into the draft. The [debug replay](https://github.com/Yukk1No/kinshoko/actions/runs/53246287937/job/164892997485)
ran 8992c6ea. The only change in f899ca5d was moving an existing HWND
test to avoid a conflict with #1695. The tray menu source is unchanged.

On Windows Server 2025 the probe launched six fresh debug processes with
identifier dev.kinshoko.guideclosetest and separate temporary data roots.
It enabled event emission in the runner copy of the blank strip and sent
the same `guide-to-window` messages as the interface branch. It counted
entries to the Win32 notification function and read settings.json after
each exit. It did not simulate the return value from Windows.

| Close case | Win32 calls | Saved trayHintShown |
| --- | ---: | --- |
| Residency off via change_setting, close lesson active | 0 | false |
| Closing during stayAsk | 0 | true |
| Closing during stayClose, then an ordinary close after reopening | 0 | true |
| Guide sent gone | 1 | true |
| Guide destroyed without gone | 1 | true |
| Closed early during pinPick | 1 | true |

Every process exited 0. Autostart stayed off. The opt-out case used the
real backup-aware exit path. Other runs ended explicitly after assertions.
WebView2 logged class unregister error 1412 during teardown. The runner
shows whether the process requested a notification and Windows accepted
it. Check actual presentation on Windows 11, including Do Not Disturb.

The same build repeated the five actions and native 73 px drag. Main kept
focus, the strip stayed 10 px below it and the frozen pixel again matched
the unobstructed desktop. [Review ZIP](https://github.com/Yukk1No/kinshoko/actions/runs/53246287937/artifacts/18444278126)
expires 2027-01-16 UTC. [Read-back](https://github.com/Yukk1No/kinshoko/actions/runs/53247164571/job/164895802877)
verified 15 screenshots and all 46 GIF frames. Magenta and cyan are
test markers. The production placeholder is empty.
