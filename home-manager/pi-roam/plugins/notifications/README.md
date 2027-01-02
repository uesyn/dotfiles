# Notifications

Experimental: `uesyn.notifications` sends a generic Web Push after a main conversation answers or fails in a Coding project. It does not send the session name, answer, project name or failure detail. The encrypted update contains the workspace ID path to the session. Clicking focuses a matching Pi Roam window or navigates the most recently focused Pi Roam window, reloading it. A new window opens only if none is available. Pairing, test and older notifications target the home page. No separate daemon or Firebase account is needed.

## Installation

1. Home Manager installs Notifications with Pi Roam. Use the **Plugins** page to turn it on or off. For a standalone build, run `nix build .#pi-roam-notifications` from the repository root. Do not install the build result alongside the managed plugin.
2. This repository’s Home Manager configuration defaults the VAPID contact to [the repository’s Issues page](https://github.com/uesyn/dotfiles/issues) without locking it. A Pi **owner** can change the public VAPID contact under **Global settings → This Pi → Web Push**, or declare it in `pi.json` as described below. Use an HTTPS contact page or a `mailto:` URI. This contact is visible to push providers. Never use an internal address or a secret. Empty means off for the entire Pi. Clearing it preserves VAPID keys and device registrations. No environment variable is used.
3. In **Your settings → Notifications**, press **Enable on this device**. Accept the browser permission and stay on this screen until confirmation completes. The server sends a real challenge to the device; the notification worker returns it to the waiting page. Try **Send test notification**. Allow 15 seconds between pairing attempts, 10 between tests.
4. All current and future readable projects are selected by default. Turn off **All projects** to select individual projects. An empty selection sends nothing. Event and project choices apply to all of your sign-ins. Device activation and removal are independent. Remove the subscription before handing a browser to someone else.

On Android, open the installed Pi Roam app rather than a Chrome tab. If this sign-in used Web Push before Pi Roam moved the app under `/pwa/`, press **Enable on this device** in the app once. Confirmation replaces this sign-in’s server record before retiring the matching browser subscription. Another sign-in’s subscription is not migrated.

## Declarative configuration

The service is a seeded Thing. Set `kinds` in the server's `pi.json` (or the device policy). Replace the example with a contact you operate:

```json
{
  "kinds": {
    "uesyn.notifications.service": {
      "value": { "subject": "https://example.org/contact" },
      "lock": true
    }
  }
}
```

In this repository Home Manager generates the file. The equivalent declaration is:

```nix
dotfiles.pi-roam.settings.kinds."uesyn.notifications.service" = {
  value.subject = "https://example.org/contact";
  lock = true;
};
```

Without `lock`, a changed file value is applied and a later owner edit stands until the field changes again. Removing the file entry does not erase the saved value. Set `subject` to `""` to disable. With `lock: true`, the owner UI is read-only and the store enforces the lock on commit. UI writes never modify `pi.json`. Changing the contact does not require re-enrolling devices.

## Privacy and lifecycle

The server contacts only recognized Google, Apple and Mozilla push paths via HTTPS. Other endpoints (including Windows push endpoints) are refused. The provider can observe timing, addressing and approximate size. A generic notice may appear on a lock screen even after access is revoked if already sent. OS/browser background restrictions apply; delivery is not guaranteed.

The plugin seeds a tickless service Thing. VAPID private material and subscriptions live in `pi.secrets`; the plugin table stores references, a subscription fingerprint and account settings. Preserve the Pi vault recovery key separately. Do not regenerate VAPID keys on vault errors. Disable sending before a restore; revoke restored sign-ins and re-enroll before enabling again. There is no automatic detection of a backup rollback. Remove devices before uninstalling the plugin. Do not log authenticated request or response bodies.

The browser uses Web Locks to serialize enrollment, replacement and removal across tabs. A subscription belongs to a browser profile, not a sign-in. Replacing one stops the previous sign-in's notifications even if enrollment fails. Use separate browser profiles to keep both. If confirmation is interrupted, reload settings first: a successful confirmation can outlive its HTTP response. To retry, wait 15 seconds and confirm replacement if prompted. Personal settings updates merge only the controls you changed, and a stale owner contact form cannot overwrite a different saved value.

Completion follows the session list’s working indicator, without a separate debounce delay. The server watches `Workspace.activity` until the main answer appears in `SessionSummary.answeredAt`, main is idle and `busy` is zero (including subagents). If main resumes, stops, fails, changes or a newer answer replaces the candidate, the old completion is discarded. Delivery rechecks this state before sending, including retries. The existing five-minute delivery window includes the wait. Failures do not wait for subagents.

The worker listens to the committed `GenerationTask.onRunEnd` of the current main conversation only. It ignores continuations, manual stops, resets and cut answers. Server checks include current project (direct parent), project visibility, Agent read access, active sign-in and subscription identity on every attempt. Devices receive notifications even when the session is open and focused. Tabs do not report focus. One subscription per sign-in, up to 12 per person. If a reference write fails, the server checks whether it committed before removing the secret. A full reconciliation runs every minute and retries after transient failures. Deactivation does not recall already accepted messages. Sessions outside projects and nested under non-project places are excluded. The server owns accepted work even after the reporting worker idles out. Delivery is best effort: starts are spaced by one second per session, up to 8 outstanding events per session and 64 per Pi. At most four background attempts run concurrently. Excess or expired events are discarded. The five-minute queue, retries for 429/5xx and duplicate suppression are in memory; server shutdown loses pending work. Delivery authorization is checked immediately before HTTPS, not atomically with external delivery.

## Testing

From `home-manager/pi-roam/plugins/notifications/` with recent Node:

```sh
npm ci --ignore-scripts
npm test
# The following need the pinned Home Manager SDK in module resolution, not npm 1.12.0:
node --test test/integration.mjs
PI_ROAM_BROWSER_TESTS=1 node --import @earendil-works/pi-roam/v1/testing/register --test test/browser.mjs
```

The integration test starts an isolated server and a scripted model. It replaces the network transport and records dispatch completion in a temporary plugin copy. It exercises enrollment, device isolation, settings conflicts, main conversation switches, success and failure, subagent exclusion, main resuming after a background subagent reports, project filtering, rejection of legacy focus reports, Agent read and project revocation, sign-out, removal during retry and worker response headers. It does not contact push services.

### Android / iOS manual checklist

Use HTTPS. On iOS 16.4+ add Pi Roam to the Home Screen and open that installed app. On Android try Chrome. Record browser/OS versions and only the provider origin, never the endpoint or keys.

- Pair, receive the confirmation, then send a test. Check that the device appears once.
- On Android, upgrade with a browser subscription, then enable in the installed app. With the same session open in Chrome, tap an update and verify the app opens instead. Confirm there is no duplicate notification.
- Select one project and leave another out. Start a main conversation in each. Keep the selected session focused and check that only the selected project notifies. Repeat with the screen locked and separately with the app fully terminated.
- Check that intermediate tool output, subagent replies and manual stops cause no separate notification. Test failure and completion switches independently.
- Verify generic text. Tap an update with the session open, with another session open and with no window open. Check window reuse and the session destination. Test notifications should open home. Disable this device, then try logout and a different account on the same browser. No new pushes should be sent for the old sign-in. An old, already queued push is possible.
