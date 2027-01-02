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

## SD card image

The image is a raw copy of a working card. It is not in git: keep it at
`~/vaerhona.dmg`, or pass another path. Flashing works on macOS only
and needs Node 22 or newer. From the root of the repo:

```
tools/flash-sd.mjs                     # uses ~/vaerhona.dmg
tools/flash-sd.mjs path/to/image.dmg   # another path
tools/flash-sd.mjs --dry-run           # check the image and card, write nothing
tools/flash-sd.mjs --help
```

It lists the cards it finds, asks before it erases one, writes the image, reads
it back to check it, and ejects the card. Test it with
`node --test tools/flash-sd.test.mjs`.

To make a new image from a card, find the card with `diskutil list` and run:

```
sudo dd if=/dev/r<disk> of=vaerhona.dmg bs=16m status=progress
```

## Node install

$ wget -O - https://raw.githubusercontent.com/sdesalas/node-pi-zero/master/install-node-v14.17.1.sh | bash

## PM2

```
pm2 start app
pm2 stop app
pm2 list
```
