# Green Vault

Your own cloud storage for video, with client review. Upload footage and cuts, organise them in projects,
send a link, and get comments pinned to the exact frame.

- A sidebar with home, search across projects, files and comments (press `/`), notifications, settings, and upload from anywhere. On phones it becomes a bar along the bottom.
- Files of any type up to 5 TB each, uploaded in parts. A dropped connection resumes; adding the same file again picks up where it stopped.
- Projects, nested folders, whole-folder upload, drag to move, versions, trash with restore.
- Frame-accurate player with timecode, drawing on the picture, replies, resolved comments, and private notes only you see.
- Review links with an optional password, end date, and separate switches for comments, approval and downloads. Clients need no account.
- 1080p copies are made automatically for files browsers can't play (ProRes, HEVC, MXF, 4K). Originals are never changed.

## Try it on a computer

Needs Node 22 or newer and ffmpeg.

```bash
npm ci
cp .env.example .env   # then set ADMIN_PASSWORD
npm start
```

## Put it online

**The quick way.** On a fresh Ubuntu server, run:

```bash
git clone https://github.com/benny-dev28/green-vault && cd green-vault && sudo bash deploy/install.sh
```

It sets up https, makes a password, and prints the address. Files are kept on the server's own disk. Allow ports 80 and 443 in your provider's network settings. To update later, run `git pull && sudo bash deploy/install.sh` in the same folder; your files and settings are kept.
Files on one server's disk have no second copy, so keep your originals somewhere else too.

Many providers, Oracle Cloud included, have a "cloud-init script" box when you create the server. Paste this there and you never need a terminal.
Choose your own password first (12 or more letters, numbers, dots, dashes or underscores), and don't use it anywhere else:

```bash
#!/bin/bash
export ADMIN_PASSWORD='change-this-password' OWNER_NAME='Your name'
git clone https://github.com/benny-dev28/green-vault /opt/green-vault && bash /opt/green-vault/deploy/install.sh
```

The address is `https://` followed by the server's public IP with dashes, then `.sslip.io`: for 203.0.113.7 it is `https://203-0-113-7.sslip.io`.

**The large way**, for terabytes: put the files in a bucket instead.

**1. Bucket.** Cloudflare R2 suits video because it doesn't charge for downloads; any S3-compatible service works.
Create a bucket, keep it private, and create an API token that can read and write it. Fill in the `S3_` settings, then run:

```bash
npm run storage:check
```

It tests the bucket and sets the rule that lets browsers upload to it. If the token isn't allowed to set the rule, it prints the text to paste into the bucket's CORS settings.

**2. Server.** Any host that runs a Docker container with a persistent disk. The disk is mounted at `/data`.

```bash
docker build -t green-vault .
```

```bash
docker run -d --name green-vault --restart unless-stopped --env-file .env -p 3000:3000 -v green-vault-data:/data green-vault
```

Put it behind https (Caddy, or the host's own), set `APP_URL` to the https address, and set `TRUST_PROXY=true`.
Run one copy only: the database is a single file on that disk.

Making 1080p copies is the heavy part. Allow at least 2 CPUs, plus free disk for the copy being made (up to about 5 GB per hour of video), or set `TRANSCODE=false`.

## Good to know

- Keep the `/data` disk. It holds projects, comments and links. With a bucket, a daily copy of the database is saved under `backups/` (the last 14 are kept).
  To restore one, stop the app and put it at `/data/green-vault.db`, deleting any `green-vault.db-wal` and `green-vault.db-shm` beside it.
- Turning downloads off removes the button and blocks the original. Anyone who can watch a video can still record it or save the stream.
- Changing `ADMIN_PASSWORD` signs out every device.
- Trash is deleted forever after 30 days (`TRASH_DAYS`), and unfinished uploads after 7 days without progress.

## Two versions, one interface

`public/` is the interface. On your own server it talks to `server/`. The version hosted on claude.ai swaps in
`hosted/js/backend.js`, which keeps data in that page's own storage (32 MB per file, about 1 GB in all). To rebuild its files into `dist/`:

```bash
npm run build:hosted
```

## Tests

```bash
npm test
```

They need ffmpeg and use local disk. With the `S3_` settings present they run against that bucket, so use an empty test bucket.
