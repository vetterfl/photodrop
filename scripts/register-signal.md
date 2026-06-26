# Signal setup (one-time, before the party)

photodrop talks to Signal through the native `signal-cli` (no Docker). You need a
**dedicated phone number** for the party bot — not your personal Signal number.
`signal-cli` (homebrew build) bundles its own Java runtime, so `java` does not
need to be on `PATH`.

There are two ways to attach a number. **Linking** is by far the easiest.

## Option A — Link to an existing Signal account (recommended)

Use a phone that already has Signal installed (e.g. a cheap prepaid SIM, or a
second device). photodrop becomes a linked device of that account.

```bash
signal-cli link -n "photodrop"
```

This prints a `sgnl://linkdevice?...` URI and an ASCII QR code. On the phone:
**Signal → Settings → Linked devices → Link new device**, then scan the QR.

After linking, confirm the account number signal-cli now controls:

```bash
signal-cli listAccounts
```

Set that number as `SIGNAL_NUMBER` in `.env`.

## Option B — Register a brand-new number

Only if the number is not yet on Signal. CAPTCHA is required:

```bash
# 1. Get a captcha token from https://signalcaptchas.org/registration/generate.html
#    (copy the value after "signalcaptcha://")
signal-cli -a "$SIGNAL_NUMBER" register --captcha "<token>"

# 2. Enter the SMS/voice code you receive
signal-cli -a "$SIGNAL_NUMBER" verify <123456>
```

## Smoke-test the daemon

```bash
# Send yourself a message
signal-cli -a "$SIGNAL_NUMBER" send -m "photodrop test" <your-own-number>

# Watch incoming messages (Ctrl-C to stop). Send a photo from a phone and
# confirm it shows up with an attachment.
signal-cli -a "$SIGNAL_NUMBER" receive
```

## Enable in photodrop

In `.env`:

```
SIGNAL_ENABLED=true
SIGNAL_NUMBER=+49...            # the linked/registered number
SIGNAL_CLI_PATH=/opt/homebrew/bin/signal-cli
# Optional: override where signal-cli stores attachments. Default:
# SIGNAL_DATA_DIR=~/.local/share/signal-cli
```

The server spawns `signal-cli -a $SIGNAL_NUMBER jsonRpc` on boot and reads its
`receive` notifications. Incoming image attachments are read from
`$SIGNAL_DATA_DIR/attachments/<id>`, ingested, and the first-time sender gets a
reply containing their gallery link (`BOT_REPLY_TEMPLATE`).

> Note: photodrop stores phone numbers **hashed only**. It can reply during the
> same conversation (it has the number transiently), but it cannot later
> re-message a guest. "Resend link" in the admin dashboard therefore shows the
> link for you to share manually; alternatively the guest just sends another
> photo to get their link again.
