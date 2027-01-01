# Location Picker

Home Manager installs `uesyn.location-picker` separately from Studio. For a
standalone build use `nix build .#pi-roam-location-picker`. Install one copy
only. Turn it off in Plugins to restore the built-in picker.

The web facet replaces the public Sessions `LocationPicker` token via
`componentOf(..., { replaces: true })`. This affects **all** callers of that
token, including Coding and Studio's standard project form, session locations
and backup settings. It does not replace `FolderPicker`, directly rendered
internal controls or the separate Change location command. Do not enable a
second replacement of the same token. No Studio dependency, custom project
form, server facet or additional filesystem permissions are needed.

## Choosing a folder

- Open the folder control and choose **Select in file browser…**. Typing
  instead uses Sessions' public `LocationPage` for recent folders, search,
  path completion, creation, presets and machine selection. The public page
  also offers scratch folders. Callers accepting a session choice receive
  those normally. A folder-only caller instead opens the browser on that
  machine with an explanation; it never receives a scratch choice.
- The browser starts at the caller's location or this device's home. Its
  machine selector is independent of the search page's temporary machine chip.
  Switching machines resets the trail. Only online machines with Use are listed.
- Use home, breadcrumbs, parent, back/forward and recently visited folders.
  Recent places are scoped to this trail. The sidebar stacks above the list on
  narrow screens. Filtering applies to loaded rows; **Show more** extends the
  window. Hidden folders are off initially.
- **Create folder** writes one child immediately, even if you later cancel.
  **Use this folder** resolves the displayed path on its machine and hands it
  back to the caller. Cancelling leaves the previous value alone. Project
  creation, model selection and privacy remain with the standard form.

## Validation

After `npm ci` in `home-manager/pi-roam/plugins/studio/`, run from the repository root:

```sh
node --test home-manager/pi-roam/plugins/messages.test.mjs
PI_ROAM_BROWSER_TESTS=1 sh home-manager/pi-roam/plugins/location-picker/tests/run.sh
```

The runner borrows the pinned SDK and Studio test fixture in a temporary tree.
Set `CHROMIUM_BIN` to a Chromium executable if it is not on PATH.
