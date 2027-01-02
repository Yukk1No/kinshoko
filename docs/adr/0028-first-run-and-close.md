# First launch and main-window close

The primary instance checks for a new install before settings recovery,
channel persistence or library startup. It must create the install data
directory itself and verify that both absolute legacy paths and migration
staging are absent under readable parents. Existing roots (even empty),
unknown paths, probe errors, migration and fallback cannot start a new
offer. Missing progress or zero libraries alone prove nothing. Removing
every trace of a profile makes a reinstall indistinguishable from new.

On a confirmed first run, startup atomically saves `first_run_offer: true`
in `onboarding.json` before any guide read or step. Later launches resume
that offer while the guide is undismissed and has pending steps, even though
the data root now exists. Quitting the app leaves the offer intact. Closing
the guide or finishing the last step consumes it in the same write as the
progress change. Manual reopen applies only to the current session.

The flag defaults to false in older files. Neither a background step nor
a manual reopen can enroll an upgrade. Reads never write progress. A failed
initial save cannot block startup. The current session retains the offer
and retries with the next successful progress write. If nothing could be
saved, the next launch lacks evidence and stays quiet. Unreadable progress
returns an error and stays intact.

A missing settings file starts with autostart off. Existing settings retain
their saved value, including the historical on default for a legacy object
without that field. Passive startup sync still respects Windows vetoes.
Only explicit confirmation uses the Settings submitter. Skipping or closing
the guide has no settings side effects.

ADR 0004 remains the default. With close-to-tray disabled, destroying the main
window uses tray Quit's backup and exit path. Auxiliary windows never choose
the process lifetime. Both preferences stay on the device during restore.
Only a resident close can show or consume the device's first tray hint.
Turning residency off leaves the hint available if it is later enabled.

The guide records five actions in order (add, find, pin, shot, stay).
Opening or creating a library does not prove it contains pictures. Keep
the earlier goals as unknown keys on disk, without crediting the new
actions or dropping a later version's payloads.

Ask about starting with Windows and staying in the notification area
when teaching close and reopen (stay), before inviting a close. This
replaces the prototype's final settings card. The guide can submit
explicit changes only at this step. An artist who declines residency
must not be told that closing will leave pins running. Settings itself
remains available independently.
