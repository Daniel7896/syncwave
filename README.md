# SyncWave 🌊

Watch YouTube and listen to music with friends, in sync, while you chat.

## Run it on your PC

```
npm install
npm start
```

Open http://localhost:3000 and enter a nickname. Search YouTube and **click any video**: that starts a room
playing it, with you as the 👑 leader. Click **🔗 Invite** and send the link to your friends.

## Features
**Watching together**
- Search YouTube inside the app (no API key needed), with YouTube-style results
- Playback is synced for everyone: play, pause, seek, skip
- 🎧 Music mode shows album art instead of the video. Volume only affects you.
- Floating emoji reactions

**Queue, playlists & history**
- Import a whole YouTube playlist (📥 Playlist button, or paste a playlist link)
- Drag ⋮⋮ to reorder the queue, 🔀 shuffle, 🗑️ clear
- Repeat: off, 🔁 whole queue, or 🔂 one video
- 🕘 History tab: recently played videos, with ▶ to play one again

**Chat**
- Typing indicator, emoji picker and timestamps
- `@name` mentions are highlighted and play a sound
- Unread count shows in the browser tab title

**Room settings (⚙️, leader only)**
- Room name
- Who controls playback: 👑 leader only, or 🎛️ everyone
- 🌐 Public (listed on the home page) or 🔒 Private (link only)
- 🔐 Password lock. People already in the room stay in.
- Pass leadership to someone, or remove a person (they can't rejoin)
- If the leader leaves for more than 15 seconds, leadership passes to the next person

## Put it online with Render (free)

1. Create a new **empty** repository on https://github.com/new (for example `syncwave`). Don't add a README.
2. Push this folder to it (git commands below). Replace `YOUR-USERNAME`:
   ```
   git remote add origin https://github.com/YOUR-USERNAME/syncwave.git
   git push -u origin main
   ```
3. Go to https://dashboard.render.com → **New** → **Blueprint**, connect your GitHub, and choose the repository.
   Render reads `render.yaml` and sets everything up. Click **Apply**.
4. In about 2 minutes your site is live at `https://syncwave-xxxx.onrender.com`. Share that link with friends.

Things to know about Render's free plan:
- It sleeps after 15 minutes with no visitors. The first visit after that takes about 30–50 seconds to wake up.
- Rooms are kept in memory, so they reset whenever the server restarts or redeploys.
- Render's servers are in data centres, and YouTube sometimes blocks searches from data centres.
  If search stops working online, get a free **YouTube Data API v3** key from Google Cloud Console and add it
  in Render → your service → **Environment** as `YOUTUBE_API_KEY`. Playing videos is not affected either way.

## Quick sharing without hosting
Run `npx cloudflared tunnel --url http://localhost:3000` and share the https link it prints.
This works only while your PC and the server are running.
