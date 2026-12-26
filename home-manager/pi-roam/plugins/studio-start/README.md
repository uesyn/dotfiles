# Studio start app

Home Manager installs this companion only for the default Pi when
`dotfiles.pi-roam.studio.enable` and `dotfiles.pi-roam.studio.startApp` are
both enabled. Requires `local.studio` on the same Pi. Do not put this in the
shared plugins directory unless all those Pis should use Studio at Home.

Each owner page checks **Preferences → This Pi → Start app** once. If it
differs, it sets Studio with the owner's `DefaultApp` capability. This changes
the shared preference for everyone on this Pi. It never changes a workspace's
**Opens with** or overrides an explicit app URL. Disable `startApp` and switch
Home Manager before choosing a different Start app permanently.

The Studio browser test covers this integration with `STUDIO_START` set to
this directory and `STUDIO_WORKTREES` pointing at the Worktrees plugin.
