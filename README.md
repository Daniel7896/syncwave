<p align="center">
  <img src="public/og.png" alt="SyncWave: watch YouTube together, in perfect sync" width="100%">
</p>

<h1 align="center">SyncWave</h1>

<p align="center">
  Real-time watch-party rooms: synced YouTube playback, a shared queue, live chat and reactions.<br>
  No sign-up. Open a room, send the link, press play.
</p>

<p align="center">
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white">
  <img alt="Express" src="https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white">
  <img alt="Socket.IO" src="https://img.shields.io/badge/Socket.IO-4-010101?logo=socketdotio&logoColor=white">
  <img alt="Vanilla JS" src="https://img.shields.io/badge/Frontend-Vanilla_JS-F7DF1E?logo=javascript&logoColor=black">
  <img alt="Deploy on Render" src="https://img.shields.io/badge/Deploy-Render-46E3B7?logo=render&logoColor=white">
</p>

---

## Screenshots

![A SyncWave room: synced video, controls, reactions and live chat](docs/room.png)

<table>
  <tr>
    <td width="62%"><img src="docs/home.png" alt="Home page with YouTube search and live rooms"></td>
    <td width="38%"><img src="docs/mobile.png" alt="Room on a phone with two-row controls and the Up next queue"></td>
  </tr>
  <tr>
    <td align="center"><sub>Home: search YouTube or join a live room</sub></td>
    <td align="center"><sub>Phone layout</sub></td>
  </tr>
</table>

## Features

**Watching together**
- Search YouTube inside the app (no API key needed), with YouTube-style results
- Play, pause, seek and skip stay in sync for everyone in the room
- 🎧 Music mode shows album art instead of the video; volume only affects you
- Floating emoji reactions over the video

**Queue, playlists & history**
- Import a whole YouTube playlist, or paste any video / playlist link
- Drag to reorder the queue, shuffle, clear, and repeat one or all
- History tab with one-click replay

**Chat**
- Typing indicator, emoji picker and timestamps
- `@name` mentions are highlighted and play a sound
- Unread count in the browser tab title

**Rooms & roles**
- 👑 Leader-only or 🎛️ everyone-can-control playback
- 🌐 Public rooms are listed on the home page; 🔒 private rooms are link-only
- 🔐 Optional password, transfer leadership, remove people
- If the leader drops for more than 15 s, leadership passes to the next person

**Built for phones too**
- Dedicated portrait and landscape layouts, bottom-sheet dialogs, safe-area support
- Lite mode turns off blur and heavy animations on older / low-power devices

## How the sync works

The server is the single source of truth. For each room it stores only `playing`, `position` and `updatedAt`,
so the current position is always `position + (now − updatedAt)` while playing.

Every action (play, pause, seek, skip) is checked against the room's permissions on the server, applied, and broadcast
to everyone over Socket.IO. Each client then runs a small correction loop once per second:

- If the local player is more than **1.5 s** off the expected position, it seeks back into line.
- If it should be playing but isn't (for example the browser blocked autoplay), it retries and shows a *Tap to join playback* button.
- When a video ends, the client tells the server; it re-sends that message if the connection dropped, so rooms never get stuck.

This keeps everyone together without flooding the network with timestamps.

## Tech stack

| Layer | Choice |
| --- | --- |
| Server | Node.js, Express, Socket.IO (rooms and state kept in memory) |
| Client | Plain HTML, CSS and JavaScript, YouTube IFrame Player API |
| Search | Reads YouTube's results page; optional YouTube Data API v3 key |
| Hosting | Render (blueprint in `render.yaml`) |

## Run it locally

```bash
npm install
npm start
```

Open http://localhost:3000, pick a nickname, search for something and click a video. That starts a room with you
as the 👑 leader. Click **Invite** to copy the link and share it.

## Deploy to Render (free)

1. Push this repository to GitHub.
2. In the [Render dashboard](https://dashboard.render.com) choose **New → Blueprint**, connect GitHub and pick this repository.
   Render reads `render.yaml` and sets everything up. Click **Apply**.
3. After about 2 minutes the site is live at `https://<your-service>.onrender.com`.

Good to know about Render's free plan:
- It sleeps after 15 minutes without visitors, and the next visit takes 30–50 s to wake it.
  A free uptime monitor that pings `/healthz` every 10 minutes keeps it awake.
- Rooms live in memory, so they reset when the server restarts or redeploys.
- YouTube sometimes blocks searches from data-centre servers. If search stops working online, add a free
  **YouTube Data API v3** key in Render → *Environment* as `YOUTUBE_API_KEY`. Playback is not affected.
- Link previews (LinkedIn, WhatsApp, X) use `public/og.png`. The server fills in its own address automatically;
  set `SITE_URL` if you use a custom domain.

## Quick sharing without hosting

Run `npx cloudflared tunnel --url http://localhost:3000` and share the https link it prints.
It works only while your PC and the server are running.
