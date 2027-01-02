# vaerhona device

Node server running on a raspberry PI for collecting weather data

Compatible with sensors DHT22/11 and BMP085, and the Raspberry PiCam

## New boxes

Run this on the box, as its normal user. It needs Node 18 or newer, git, and the
tools to build Node packages (`build-essential` and `python3`).

```
curl -fsSL https://raw.githubusercontent.com/hakonkrogh/vaerhona/box-stable/device/updater/install.sh -o install.sh
bash install.sh
```

To move a box that runs the app in another way, give the folder that has its
`.env`, so that it keeps its box id: `bash install.sh ~/vaerhona-server`. This
also disables PM2. Boxes set up before the monorepo track the archived
`vaerhona-server` repo, and get no changes made here until they are moved.

`UPDATE_CHANNEL=test bash install.sh` makes it a test box.

The script sets up `/opt/vaerhona` and three systemd units:

- `vaerhona.service`: the app. Log: `journalctl -fu vaerhona`
- `vaerhona-updater.service`: one check for a new version. Log:
  `journalctl -u vaerhona-updater`
- `vaerhona-updater.timer`: starts the check every hour

The units themselves are not updated remotely. Run the script again for that.

## Releasing box code

Merging to `main` does not change any box. Each box follows a branch:
`box-stable`, or `box-test` if its `.env` has `UPDATE_CHANNEL=test`.

1. Run the workflow "Release box code" on GitHub with the channel `test`. The
   test boxes get the code within about an hour.
2. Check that a test box works: that its place gets new photos, and what its
   updater log says.
3. Run the workflow again with the channel `stable`. All other boxes then get
   the version that `box-test` points to.

To go back, run the same steps from an older branch or tag. From a computer,
`git push --force origin <commit>:refs/heads/box-stable` does the same at once.

A new version is first on trial. The box goes back to the old version by itself
if the app has not run for 10 minutes without a restart within half an hour, or
if Bluetooth or the upload of a photo worked before the update and does not work
after it. It tries a failed version again the next day, up to three times. See
`updater/updater.js`.

After changing the packages, commit `package-lock.json` too. The boxes install
exactly what it says.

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

## SD card Image

https://blog.jaimyn.dev/the-fastest-way-to-clone-sd-card-macos/

- brew install coreutils
- diskutil list
- sudo gdd if=/dev/r<disk> of=vaerhona.dmg status=progress bs=16M
- sudo diskutil unmountDisk /dev/<disk>
- sudo gdd of=/dev/r<disk> if=vaerhona.dmg status=progress bs=16M

## Node install

$ wget -O - https://raw.githubusercontent.com/sdesalas/node-pi-zero/master/install-node-v14.17.1.sh | bash

The version in this script is too old for the app, which needs Node 18 or newer.
