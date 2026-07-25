# Slideshow on a Raspberry Pi (kiosk, no screen sleep)

Goal: the Pi boots straight into the fullscreen slideshow and the display
**never blanks or powers off** for the whole party.

The slideshow webapp does **not** keep the screen awake by itself. The browser
Wake Lock API needs a secure context (HTTPS or `localhost`); the Pi points at a
plain-http LAN host (`http://photos.lan`), so that API is unavailable and no-ops.
Screen-awake is therefore handled at the OS level, below.

Assumes Raspberry Pi OS (Bookworm) with the desktop. Point the kiosk at the
kralle server, e.g. `http://photos.lan/slideshow/` (or `http://192.168.188.240/slideshow/`).

## 1. Disable console/framebuffer blanking (survives reboot)

Append `consoleblank=0` to the kernel cmdline (single line, space-separated):

```bash
sudo sed -i 's/$/ consoleblank=0/' /boot/firmware/cmdline.txt
```

## 2. Disable screensaver + DPMS power-off

`scripts/kiosk.sh` already runs the right knobs at launch (`xset` on X11,
`swayidle` kill on Wayland), so if you autostart via that script you can skip
manual setup. To also cover the desktop's own screensaver:

- **X11 session:** the `xset s off / s noblank / -dpms` in `kiosk.sh` is enough.
  Confirm the session is X11: `echo $XDG_SESSION_TYPE` → `x11`.
- **Wayland session (labwc, Pi OS default):** `xset` does nothing. Either switch
  to X11 (`sudo raspi-config` → Advanced → Wayland → X11), **or** stop the idle
  daemon: `systemctl --user mask swayidle` (name may vary by image).

Switching to **X11 is the simplest reliable path** for a one-night kiosk.

## 3. Autostart the slideshow on boot

Enable desktop autologin (`sudo raspi-config` → System → Boot/Auto Login →
Desktop Autologin), then add an autostart entry that runs `kiosk.sh`.

Copy `scripts/kiosk.sh` onto the Pi (e.g. `~/photodrop-kiosk.sh`, `chmod +x`),
then:

```bash
mkdir -p ~/.config/autostart
cat > ~/.config/autostart/photodrop.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=photodrop slideshow
Exec=/home/pi/photodrop-kiosk.sh http://photos.lan/slideshow/
X-GNOME-Autostart-enabled=true
EOF
```

Adjust the path and the URL. Reboot to test.

## 4. Verify

After boot, leave the Pi untouched for ~15 min. Screen must stay on and the
slideshow keep cycling. If it sleeps:

- `echo $XDG_SESSION_TYPE` — if `wayland`, do step 2's Wayland branch.
- `xset q | grep -A2 'Screen Saver'` (X11) — timeout should be `0`.
- Check `consoleblank=0` landed: `cat /proc/cmdline`.

## Notes

- `kiosk.sh` default URL is `http://localhost:3000/slideshow/` — only correct if
  the slideshow server runs **on the Pi itself**. For the kralle deployment pass
  the LAN URL as the first argument (as in the autostart entry above).
- macvlan gotcha still applies: kralle can't curl its own container, but the Pi
  (a separate LAN device) reaches `http://photos.lan` fine.
