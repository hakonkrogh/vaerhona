# vaerhona device

Node server running on a raspberry PI for collecting weather data

Compatible with sensors DHT22/11 and BMP085, and the Raspberry PiCam

## New boxes

Clone this repo and run the app from this `device/` folder. `.env`, `snapshot.jpg`
and the firmware update all use the folder the app is started from.

Boxes set up before the monorepo still track the archived `vaerhona-server` repo.
They do not get changes made here.

## Live camera

`/setup` on the website can show what the camera sees, over Bluetooth
(`camera-stream.js`). It needs one of `rpicam-vid`, `libcamera-vid` or
`raspivid`, which come with the same packages as the photo commands. The first
one that gives a picture is used.

Only one process can use the camera, so anything new that uses it must run
inside `withCameraFree()`.

If a box has been updated and the page still does not show the live camera,
disable and enable Bluetooth on the phone or computer. It may remember the old
list of what the box can do.

## Disk space

Boxes often have an 8 GB SD card. Before every snapshot, `housekeeping.js` keeps
it from filling up:

- A PM2 log over 5 MB is cut down to its last 1 MB.
- The system journal is cut down to about 50 MB.
- Any other file in `/var/log` over 20 MB is emptied.
- With less than 1 GB free, the apt and npm caches are deleted too, once per
  start of the app.

The system parts need `sudo` with no password. Without it, only the PM2 logs and
the npm cache are handled, and `diagnostics.disk` shows how it goes.

Do not log something that happens every second or minute. Count it in
`diagnostics.js` instead.

## Diagnostics

Each snapshot has a `diagnostics` field that tells how the box is doing
(`diagnostics.js`). It is stored with the snapshot in MongoDB. The public API
does not return it. A value the box can't give is left out.

| Group | What it has |
|---|---|
| `app` | Code version, Node version, seconds since start, memory use |
| `system` | Pi model, kernel, the box's clock, seconds since boot, load, CPU temperature, memory, swap |
| `disk` | Size, free space, used percent, used inodes, `readOnly` (a failing card), `cardMb` (the whole card, much larger than `totalMb` if the file system was never expanded), MB written since boot, log sizes |
| `power` | Too low voltage or slowed down, now and since boot |
| `wifi` | Signal in dBm and quality |
| `sensor` | Readings and failed ones since start, seconds since the last good one (`null` if none) |
| `sinceLastReport` | Pings and failed ones (one per minute), failed photos and uploads, the last error |

A box that can't take a photo sends nothing, so its failures come with the next
snapshot that works. They are kept in memory only, so the daily reboot clears them.

To see the latest for each place, in `mongosh`:

```
db.snapshots.aggregate([
  { $match: { dateAdded: { $gt: new Date(Date.now() - 864e5) } } },
  { $sort: { dateAdded: -1 } },
  { $group: { _id: "$placeCuid", date: { $first: "$dateAdded" }, diagnostics: { $first: "$diagnostics" } } }
])
```

## SD card Image

https://blog.jaimyn.dev/the-fastest-way-to-clone-sd-card-macos/

- brew install coreutils
- diskutil list
- sudo gdd if=/dev/r<disk> of=vaerhona.dmg status=progress bs=16M
- sudo diskutil unmountDisk /dev/<disk>
- sudo gdd of=/dev/r<disk> if=vaerhona.dmg status=progress bs=16M

## Node install

$ wget -O - https://raw.githubusercontent.com/sdesalas/node-pi-zero/master/install-node-v14.17.1.sh | bash

## PM2

```
pm2 start app
pm2 stop app
pm2 list
```
