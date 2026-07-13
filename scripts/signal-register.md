# Registering the Signal number (SMS)

photodrop talks to Signal through `signal-cli` running **inside** the container
(built by `Dockerfile.signal`). The Signal account is stored on the `/data`
volume (`/data/signal`), so it survives restarts and is shared between the
one-off commands below and the running daemon.

> Use a **dedicated** number (per the project decision), never a personal one —
> registering takes the number over and unregisters Signal on any other device
> using it.

All commands assume the kralle deployment (`~/photodrop`, `compose.kralle.yaml`).
Run them on the host over SSH.

## 0. Build the Signal image

```bash
docker compose -f compose.kralle.yaml build
```

## 1. Get a captcha token

Signal requires a captcha for registration.

1. Open <https://signalcaptchas.org/registration/generate.html> in a browser.
2. Solve it. The page then tries to open the Signal app — instead **copy the
   link** it wants to open (right-click → Copy Link, or from the address bar).
   It looks like `signalcaptcha://signal-hcaptcha.<long-token>`.

## 2. Request the SMS code

Replace `+49XXXXXXXXXX` with the dedicated number and paste the captcha token:

```bash
docker compose -f compose.kralle.yaml run --rm --entrypoint signal-cli photodrop \
  -a +49XXXXXXXXXX register --captcha 'signalcaptcha://signal-hcaptcha.<token>'
```

- Signal sends a 6-digit code by **SMS**.
- For a landline / no-SMS number, add `--voice` to get a voice call instead.
- `--rm` throwaway container; it inherits `XDG_DATA_HOME=/data/signal` from the
  service, so the account is written where the daemon will read it.

## 3. Verify with the code

```bash
docker compose -f compose.kralle.yaml run --rm --entrypoint signal-cli photodrop \
  -a +49XXXXXXXXXX verify 123456
```

## 4. (optional) Set the display name guests see

```bash
docker compose -f compose.kralle.yaml run --rm --entrypoint signal-cli photodrop \
  -a +49XXXXXXXXXX updateProfile --name 'photodrop'
```

## 5. Smoke-test receiving

```bash
docker compose -f compose.kralle.yaml run --rm --entrypoint signal-cli photodrop \
  -a +49XXXXXXXXXX receive
```

Send a photo to the number from another phone, re-run — you should see the
envelope. (Stop here; the daemon does the real receiving.)

## 6. Enable Signal + restart the daemon

Edit `~/photodrop/.env`:

```
SIGNAL_ENABLED=true
SIGNAL_NUMBER=+49XXXXXXXXXX
```

Then:

```bash
docker compose -f compose.kralle.yaml up -d --force-recreate
docker logs photodrop 2>&1 | grep -i signal   # → "starting signal-cli for +49…"
```

Now a photo sent to the number appears on the slideshow + in the sender's
gallery, and the sender gets the reply link.

## Gotchas

- **One accessor at a time.** signal-cli locks the account. Don't run `register`
  / `verify` / `receive` while the daemon is up (`SIGNAL_ENABLED=true`). Keep
  Signal disabled until step 6, or `docker compose -f compose.kralle.yaml stop`
  first.
- **Re-registering** the same number later needs a fresh captcha each time.
- **Rate limits:** too many attempts → wait it out; captcha tokens are single-use
  and expire quickly, so grab a fresh one right before step 2.
