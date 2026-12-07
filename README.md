# SyncWave 🎬🎶

Watch YouTube videos and listen to music with friends, in sync, while chatting.

## Run it

```
npm install
npm start
```

Open http://localhost:3000 and enter a nickname. On the home screen, search YouTube and **click any video**.
That creates a room, starts the video, and makes you the leader. Click **🔗 Invite** and send the link to your friends.
The home screen also lists **public rooms** you can join, and you can join any room by typing its code at the top.

## Features
- **Search YouTube inside the app.** No API key is needed. Results look like YouTube's own list. Click a result to play it, or use "+ Queue" inside a room.
- **Public rooms on Home.** The leader can switch the room between 🌐 Public and 🔒 Private.
- **The room leader is in control.** Whoever creates the room is the leader 👑, and only the leader can search, add, play, pause, seek, skip or edit the queue. Everyone else watches, chats and reacts.
- **Hand over leadership.** The leader clicks "Make leader" next to a friend's name. If the leader refreshes, they keep the role. If they leave for more than 15 seconds, it passes to the next person.
- Rooms with shareable invite links
- Synced play, pause, seek and skip for everyone in the room
- Shared queue: paste YouTube, youtu.be, Shorts or YouTube Music links
- Live chat, a list of who's in the room, and floating emoji reactions
- 🎧 Music mode: shows album art instead of the video
- Your volume and mute settings affect only you

## Letting friends join from other places
- **Same Wi-Fi:** friends open `http://<your-PC-IP>:3000`. Find your IP with `ipconfig`, and allow Node through Windows Firewall.
- **Over the internet (quick):** run a tunnel such as `npx cloudflared tunnel --url http://localhost:3000` and share the URL it prints.
- **Always online:** deploy the folder to a Node host that supports WebSockets (Render, Railway, Fly.io).

## Optional: official YouTube API for search
Search works without a key. To use the official YouTube Data API instead, set a key before starting:

```
$env:YOUTUBE_API_KEY="your-key"; npm start
```
