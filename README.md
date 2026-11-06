# Mile Marker

A self-hosted running plan tracker. It has no dependencies beyond Node or Docker, and each plan is stored as a JSON file in `data/plans`.

## Install with Docker

Copy this folder to your server, then run these commands from inside it:

```sh
mkdir -p data
PUID=$(id -u) PGID=$(id -g) docker compose up -d --build
curl http://127.0.0.1:3000/healthz
```

The last command should print `{"ok":true}`. The app starts again automatically after a reboot.

If port 3000 is taken, add `MILE_MARKER_PORT=3100` to the start command and use that port in the Tailscale step.

## Install without Docker

This needs Node 18 or newer.

```sh
node server.js
```

To keep it running, edit `mile-marker.service` and install it with systemd:

```sh
sudo cp mile-marker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mile-marker
```

## Make it available on Tailscale

The app only listens on the server itself. Tailscale Serve publishes it to your tailnet, not the public internet:

```sh
sudo tailscale serve --bg --https=443 localhost:3000
tailscale serve status
```

The status command shows the address, such as `https://your-server.your-tailnet.ts.net`. Serve resumes on its own after a reboot.

If it reports that HTTPS isn't enabled, turn on MagicDNS and HTTPS certificates in the Tailscale admin console, then run the command again.

To stop publishing it:

```sh
sudo tailscale serve --https=443 off
```

Serve uses one configuration per HTTPS port. If you already publish something on 443, choose another port, such as `--https=8443`.

## Install it on your phone

Connect your phone to Tailscale and open the address in your browser.

- **iPhone:** In Safari, tap Share, then Add to Home Screen.
- **Android:** In Chrome, open the menu, then tap Add to Home screen or Install app.

Phones copy the icon when you add the app, so after an icon change, remove it from the home screen and add it again.

## Move your data from the Claude version

1. In the Claude version, open **Progress** and choose **Download backup (JSON)**.
2. On your server's address, open **Progress** and choose **Restore from backup**.
3. Check the details and confirm.

After that, use one version only. They don't sync with each other.

## Back up your data

Include the `data` folder in your server backups. You can copy it while the app is running because each file is replaced in one step. You can also download a backup from the **Progress** tab.

To restore from a copy of the folder, stop the app, put the `data` folder back and start the app again.

## Update

Replace everything in this folder except `data`, then run:

```sh
PUID=$(id -u) PGID=$(id -g) docker compose up -d --build
```

Without Docker, restart the app or run `sudo systemctl restart mile-marker`.

## Smooth tab (optional)

The Smooth tab previews a Smashrun run with its GPS track corrected by
[run_smooth](../run_smooth): realistic distance, splits and the matched route. From the preview
you can replace the run on Smashrun with the smoothed version, and restore the original later.
Both need the passphrase set on the run_smooth side.

**Strava (optional):** connect once at the bottom of the Smooth tab (it needs the passphrase and
your own Strava API app; see run_smooth's README). A preview then has **Post to Strava**, and
**Replace on Smashrun** can post the smoothed run too. Each run is posted once, and its Stats page
links to it.

**Log in Mile Marker** then records the run as it is on Smashrun at that moment, with its
distance, time and link. If you replaced it, that's the smoothed run; if not, the original. It
offers the workout scheduled on the run's date, a workout already linked to that run (to update
it after smoothing), or a new unplanned run. Each log can be undone from the message that follows.

When the Smashrun token expires (about every 60 days), the tab says so and shows a box to paste a
new one, with a link to get it. It needs the passphrase too.

run_smooth runs as its own container on Mile Marker's Docker network. Start Mile Marker first,
then follow the web service steps in run_smooth's README. Mile Marker finds it at
`http://run-smooth:8000`; set `SMOOTHER_URL` to change that. Without it, the rest of the app
works as usual and the tab says the smoother isn't running.

## Stats tab (optional)

The Stats tab shows your Smashrun runs from a copy kept on this server by
[run_smooth](../run_smooth): this week, month and year against the same stretch before, weekly
distance, pace over time and a sortable list of runs. Tap a run for its own page: splits, the
route drawn from its GPS track, and pace, elevation and cadence along the run. **See all** under
Achievements lists every achievement with what you've earned and how close you are to the rest. It's separate
from your plan and never changes it.

**Shoes** (on Stats, and **All shoes** for the list) tracks how far each pair has gone. Each run
counts toward the newest pair started by that day and not retired; pick another pair on a run's page
if you swapped. Shoes are saved by Mile Marker in `data/shoes.json` (`GET`/`PUT /api/shoes`), not in
the backup download, so keep the `data` folder backed up.

Tap **Sync now** to copy new runs. Syncing only reads from Smashrun. It copies runs since
`SYNC_SINCE` in run_smooth's `docker-compose.yml`. The mi/km switch is remembered on each device.
Mile Marker forwards `/api/runs`, `/api/runs/<id>`, `/api/runs/sync`, `/api/achievements` and `/api/streets/<box>` (the faint street map behind a run's route) to run_smooth; see "Run
copy" in its README.

## Good to know

- **Access:** There is no login. Anyone who can reach the server's address on your tailnet can see and change your data, so check who you share that machine with.
- **Fonts:** The page loads its fonts from Google Fonts when it can, which means your browser contacts Google. Without that connection, it uses system fonts and works the same way.
- **Icons:** `tools/icons.js` draws every icon in `public/`. The header of that file explains how to run it.
- **Connection:** Your device needs Tailscale connected to open the app or save changes. Offline use isn't supported.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The app can't save, or the container restarts with a permission error | Run `sudo chown -R $(id -u):$(id -g) data`, then start it again with `PUID` and `PGID` set as shown above |
| The address doesn't load | Run `curl http://127.0.0.1:3000/healthz` on the server. If that works, check `tailscale serve status` and that Tailscale is connected on your device |
| The container won't start | Run `docker compose logs mile-marker` |
