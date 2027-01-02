# Give the first-run guide its own window and session facts

The artist closes the library while learning how to call it back. The
guide must remain visible and useful during that interval. A React child
of main would vanish. An owned popup follows its owner on destruction.
A display-sized overlay can interrupt other applications (ADRs 0011
and 0013).

Use a single small, unowned top-level Tauri WebView in the resident
process. Create it only on an explicit guide request, share the existing
WebView2 profile and destroy it on dismissal. Showing or moving it must
leave keyboard focus with the current application. Windows tool-window
and no-activation styles are applied before showing it. Only main decides
close-to-tray versus backup and exit (ADR 0028).

Keep the last physical position when main disappears. When main is
visible, use its outer bounds, monitor work area and scale. Reserve space
on initial show if possible. Clamp the strip to the work area after a
move or maximize. A future main that hides instead of being destroyed
would report the same close/show transitions. This leaves ADR 0004 intact.

For Kinshoko capture, acknowledge the hide on the UI thread and wait for
desktop composition on the grab worker before reading reference sources
or pixels. Restore on idle only, rechecking at dispatch. A queued capture
keeps the strip hidden. This leaves other screen recorders alone.

The session owns action facts independently of the current lesson and
of both WebViews. Readers subscribe to guide-activity invalidations and
read a snapshot. Retain completed actions across later changes, including
a cancelled attempt after a successful capture. Keep raw identities in
the producer, and count imports from projected receipts. The interface
will choose when to advance, skip or replay a lesson through ADR 0028's
durable progress commands. Collecting session facts alone never enrolls
an upgrade, writes preferences or opens a window.

A resident close needs only one explanation. Observe the live strip's
`guide-to-window` cue while it is asking about residency (`stayAsk`) or
inviting the close (`stayClose`), including practice. Snapshot it before
publishing the close. The worker records `trayHintShown` for that device
without calling Windows in these cases. Dismissal, native destruction,
a different lesson or simply having pending steps cannot suppress a
future hint. An ordinary resident close still retries a rejected notice.
A close that exits never shows or consumes the hint (ADR 0028).

Use words for finding the tray icon. Shell_NotifyIconGetRect has no
documented overflow membership or chevron bounds.

[Spike and measurements](https://github.com/Yukk1No/kinshoko/blob/dc51399d78ace6288e127331f56ef98efa29f231/docs/research/v14-guide-window.md).
The extra WebView cost about 28 MiB of private memory on one runner with
minimal pages. Measure main-window lifetime on the maintainer's PC
separately.
