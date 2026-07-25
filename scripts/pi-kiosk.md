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

**Primary (session-agnostic, recommended):** the Pi-native toggle works on both
X11 and Wayland and survives reboot:

```bash
sudo raspi-config nonint do_blanking 1   # 1 = DISABLE blanking (0 re-enables)
```

This is what's applied on the party Pi. The party Pi runs the **Wayland (labwc)**
desktop (Pi OS Bookworm default), where `xset` does nothing — so `do_blanking`
is the fix that actually takes effect there.

`scripts/kiosk.sh` also runs `xset s off / s noblank / -dpms` at launch, but that
only helps on an **X11** session (`echo $XDG_SESSION_TYPE` → `x11`); it's a no-op
under Wayland. So don't rely on the script alone — set `do_blanking` above.

## 3. Autostart the slideshow on boot

Enable desktop autologin (`sudo raspi-config` → System → Boot/Auto Login →
Desktop Autologin; check with `sudo raspi-config nonint get_autologin` → `0`
means on). The party Pi already has it on.

Copy `scripts/kiosk.sh` onto the Pi (e.g. `~/photodrop-kiosk.sh`, `chmod +x`),
then add an XDG autostart entry. On Pi OS Bookworm the labwc session runs
`lxsession-xdg-autostart`, so `~/.config/autostart/*.desktop` is honoured (and
`kiosk.sh` adds `--ozone-platform=wayland` itself when it sees `WAYLAND_DISPLAY`):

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

The mouse cursor auto-hides after 3 idle seconds — handled in the slideshow web
app itself (Wayland-proof), so no `unclutter`/`xset` cursor tricks are needed.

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
