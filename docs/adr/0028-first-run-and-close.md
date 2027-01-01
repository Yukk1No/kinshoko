# First launch and main-window close

The primary instance decides before settings recovery, channel persistence or
library startup. Only successful creation of the install data directory counts
as positive evidence. Both absolute legacy paths and migration staging must
have readable parent directories and be verifiably absent. An existing root
(even empty), unknown paths, probe errors, migration and fallback all suppress
automatic opening. Missing progress or zero libraries alone prove nothing.
The evidence concerns this installation. Deleting every trace of a profile
makes it indistinguishable from a fresh install.

The launch decision is process-local. Reading progress never writes it.
Dismissal and finished steps suppress opening. Manual reopen resumes progress
even on upgrades. A failed progress read is an error, never a reset.

A missing settings file starts with autostart off. Existing settings retain
their saved value, including the historical on default for a legacy object
without that field. Passive startup sync still respects Windows vetoes.
Only explicit confirmation uses the Settings submitter. Skipping or closing
the guide has no settings side effects.

ADR 0004 remains the default. With close-to-tray disabled, destroying the main
window uses tray Quit's backup and exit path. Auxiliary windows never choose
the process lifetime. Both preferences stay on the device during restore.
