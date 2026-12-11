const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const YT_KEY = process.env.YOUTUBE_API_KEY || '';
const REACTIONS = ['❤️', '😂', '🔥', '👏', '😮', '🎉'];
const LEADER_GRACE_MS = 15000;   // time a disconnected leader has to come back (e.g. page refresh)
const MAX_QUEUE = 300;
const MAX_HISTORY = 40;

const app = express();
const server = http.createServer(app);
const io = new Server(server, { pingInterval: 20000, pingTimeout: 20000 });

// Serve the page with its own address filled in, so link previews (LinkedIn, WhatsApp, X) get absolute URLs.
// Set SITE_URL to force a specific address, e.g. a custom domain.
app.set('trust proxy', true);
const INDEX_FILE = path.join(__dirname, 'public', 'index.html');
app.get(['/', '/index.html'], (req, res, next) => {
  fs.readFile(INDEX_FILE, 'utf8', (err, html) => {
    if (err) return next(err);
    const proto = req.protocol === 'https' ? 'https' : 'http';
    const host = (req.get('host') || 'localhost').replace(/[^a-z0-9.:-]/gi, '');
    const site = (process.env.SITE_URL || `${proto}://${host}`).replace(/\/+$/, '').replace(/[<>"']/g, '');
    res.type('html').send(html.replaceAll('__SITE__', site));
  });
});
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.get('/healthz', (req, res) => res.send('ok'));

// ======================= YouTube helpers =======================
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const decode = (s = '') =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
   .replace(/&lt;/g, '<').replace(/&gt;/g, '>');

function parseUrl(input) {
  input = String(input || '').trim();
  if (/^[\w-]{11}$/.test(input)) return { videoId: input };
  try {
    const u = new URL(input);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    const ok = (id) => (id && /^[\w-]{11}$/.test(id) ? id : null);
    const list = /^[\w-]{10,64}$/.test(u.searchParams.get('list') || '') ? u.searchParams.get('list') : null;
    if (host === 'youtu.be') return { videoId: ok(u.pathname.slice(1).split('/')[0]), list };
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
      return { videoId: ok(u.searchParams.get('v')) || (m && m[1]) || null, list };
    }
  } catch { /* not a URL */ }
  return {};
}

async function fetchInfo(videoId) {
  try {
    const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const j = await res.json();
    return { title: j.title, author: j.author_name };
  } catch {
    return null;
  }
}

async function fetchInitialData(url) {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' },
  });
  const html = await r.text();
  const m = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw new Error('YouTube did not return results');
  return JSON.parse(m[1]);
}

// Pull video entries out of YouTube page data (handles old and new page layouts).
function extractVideos(data) {
  const out = [];
  const seen = new Set();
  const push = (v) => { if (v.videoId && !seen.has(v.videoId)) { seen.add(v.videoId); out.push(v); } };
  const text = (t) => t?.simpleText || t?.runs?.map((x) => x.text).join('') || '';
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    const vr = o.videoRenderer || o.playlistVideoRenderer;
    if (vr) {
      return push({
        videoId: vr.videoId,
        title: text(vr.title),
        author: text(vr.ownerText) || text(vr.shortBylineText),
        duration: text(vr.lengthText),
        views: vr.shortViewCountText?.simpleText || '',
        published: vr.publishedTimeText?.simpleText || '',
      });
    }
    if (o.lockupViewModel) {
      const v = o.lockupViewModel;
      if (v.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO') return;
      const meta = v.metadata?.lockupMetadataViewModel;
      const parts = meta?.metadata?.contentMetadataViewModel?.metadataRows?.flatMap((row) => row.metadataParts || []) || [];
      let duration = '';
      (function findBadge(x) {
        if (duration || !x || typeof x !== 'object') return;
        if (x.thumbnailBadgeViewModel && /^\d+(:\d+)+$/.test(x.thumbnailBadgeViewModel.text || '')) { duration = x.thumbnailBadgeViewModel.text; return; }
        for (const k in x) findBadge(x[k]);
      })(v.contentImage);
      return push({
        videoId: v.contentId,
        title: meta?.title?.content || '',
        author: parts[0]?.text?.content || '',
        duration,
        views: parts[1]?.text?.content || '',
        published: parts[2]?.text?.content || '',
      });
    }
    for (const k in o) walk(o[k]);
  })(data);
  return out;
}

const withViews = (v) => {
  const n = (v.views || '').replace(/\s*views?$/i, '');
  return { ...v, views: n ? n + ' views' : '' };
};

async function searchYouTube(q) {
  if (YT_KEY) {
    const url = 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=20'
      + `&q=${encodeURIComponent(q)}&key=${YT_KEY}`;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error?.message || 'Search failed');
    return (j.items || []).map((i) => ({
      videoId: i.id.videoId, title: decode(i.snippet.title), author: decode(i.snippet.channelTitle),
      duration: '', views: '', published: '',
    }));
  }
  const data = await fetchInitialData(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&sp=EgIQAQ%253D%253D`);
  // Results without a duration are live streams, which can't be kept in sync, so skip them.
  return extractVideos(data).filter((v) => v.duration).slice(0, 24).map(withViews);
}

async function fetchPlaylist(listId) {
  const data = await fetchInitialData(`https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`);
  const title = data?.metadata?.playlistMetadataRenderer?.title || 'playlist';
  return { title, videos: extractVideos(data).filter((v) => v.title && !/^\[(Private|Deleted) video\]$/.test(v.title)) };
}

// ======================= rooms =======================
const rooms = new Map();
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function getRoom(id) {
  let r = rooms.get(id);
  if (!r) {
    r = {
      id, name: '', isPublic: true, mode: 'leader', passwordHash: null, repeat: 'off',
      users: new Map(), members: new Set(), banned: new Set(),
      leader: null, leaderName: '', leaderTimer: null,
      queue: [], current: null, history: [], playing: false, position: 0, updatedAt: Date.now(),
      messages: [], cleanup: null,
    };
    rooms.set(id, r);
  }
  clearTimeout(r.cleanup);
  return r;
}

const posOf = (r) => (r.playing ? r.position + (Date.now() - r.updatedAt) / 1000 : r.position);
// "4:17" or "1:02:03" -> seconds (0 if unknown)
const parseDur = (d) => String(d || '').split(':').reduce((acc, n) => (/^\d+$/.test(n) ? acc * 60 + Number(n) : NaN), 0) || 0;
const newItem = (v, addedBy) => ({
  key: crypto.randomUUID(), videoId: v.videoId, title: v.title || 'YouTube video',
  author: v.author || '', duration: v.duration || '', durationSec: parseDur(v.duration), addedBy,
});

function setPlayback(r, playing, position) {
  r.playing = playing;
  r.position = Math.max(0, Number(position) || 0);
  r.updatedAt = Date.now();
}

function setCurrent(r, item) {
  r.current = item;
  setPlayback(r, !!item, 0);
  if (item) {
    r.history = [item, ...r.history.filter((h) => h.videoId !== item.videoId)].slice(0, MAX_HISTORY);
  }
}

function startNext(r) {
  const prev = r.current;
  if (prev && r.repeat === 'one') return setCurrent(r, { ...prev, key: crypto.randomUUID() });
  if (prev && r.repeat === 'all') r.queue.push({ ...prev, key: crypto.randomUUID() });
  setCurrent(r, r.queue.shift() || null);
}

function publicUser(r, u) {
  return { id: u.id, name: u.name, hue: u.hue, isLeader: u.clientId === r.leader };
}

function broadcast(r) {
  io.to(r.id).emit('state', {
    name: r.name, isPublic: r.isPublic, mode: r.mode, locked: !!r.passwordHash, repeat: r.repeat,
    current: r.current, queue: r.queue, history: r.history,
    playing: r.playing, position: posOf(r),
    leader: r.leader, leaderName: r.leaderName,
    users: [...r.users.values()].map((u) => publicUser(r, u)),
  });
}

function pushMessage(r, msg) {
  msg = { id: crypto.randomUUID(), ts: Date.now(), ...msg };
  r.messages.push(msg);
  if (r.messages.length > 150) r.messages.shift();
  io.to(r.id).emit('chat', msg);
}
const system = (r, text) => pushMessage(r, { system: true, text });

function setLeader(r, user) {
  clearTimeout(r.leaderTimer);
  r.leaderTimer = null;
  r.leader = user ? user.clientId : null;
  r.leaderName = user ? user.name : '';
}

const isOnline = (r, clientId) => [...r.users.values()].some((u) => u.clientId === clientId);

io.on('connection', (socket) => {
  const room = () => rooms.get(socket.data.room);
  const user = () => room()?.users.get(socket.id);
  const isLeader = () => { const r = room(), u = user(); return !!(r && u && r.leader === u.clientId); };
  const canControl = () => { const r = room(); return !!(r && user() && (r.mode === 'everyone' || isLeader())); };

  // Wrap a handler so it only runs for allowed users. Last arg may be an ack callback.
  const guard = (check, error) => (fn) => (...args) => {
    const ack = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : () => {};
    if (!check()) return ack({ ok: false, error });
    fn(room(), user(), ...args);
  };
  const leaderOnly = guard(isLeader, 'Only the room leader can do that.');
  const controlOnly = guard(canControl, 'Only the room leader can control playback in this room.');

  // ----- joining -----
  socket.on('join', ({ room: roomId, name, clientId, password } = {}, ack = () => {}) => {
    roomId = String(roomId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
    name = String(name || '').trim().slice(0, 24);
    clientId = String(clientId || '').slice(0, 64) || socket.id;
    if (!roomId || !name) return ack({ ok: false, error: 'Name and room are required.' });

    const existing = rooms.get(roomId);
    if (existing) {
      if (existing.banned.has(clientId)) return ack({ ok: false, error: 'You were removed from this room.' });
      const known = existing.members.has(clientId) || existing.leader === clientId;
      if (existing.passwordHash && !known) {
        if (!password) return ack({ ok: false, needPassword: true, error: 'This room is locked. Enter the password.' });
        if (hash(password) !== existing.passwordHash) return ack({ ok: false, needPassword: true, error: 'Wrong password.' });
      }
    }

    if (socket.data.room) leave();
    const r = getRoom(roomId);
    socket.join(roomId);
    socket.data.room = roomId;
    const hue = parseInt(hash(name).slice(0, 2), 16) * 360 / 256 | 0;
    const u = { id: socket.id, clientId, name, hue };
    const wasEmpty = r.users.size === 0;
    r.users.set(socket.id, u);
    r.members.add(clientId);

    if (r.leader === clientId) setLeader(r, u);                         // leader came back
    else if (!r.leader || (wasEmpty && !r.leaderTimer)) setLeader(r, u); // new or empty room

    ack({ ok: true, you: socket.id, messages: r.messages });
    system(r, `${name} joined the room${r.leader === clientId ? ' 👑' : ''}`);
    broadcast(r);
  });

  // ----- chat -----
  socket.on('chat', (text) => {
    const r = room(), u = user();
    text = String(text || '').trim().slice(0, 500);
    if (!r || !u || !text) return;
    pushMessage(r, { name: u.name, hue: u.hue, userId: u.id, isLeader: r.leader === u.clientId, text });
  });

  socket.on('typing', () => {
    const r = room(), u = user();
    if (r && u) socket.to(r.id).emit('typing', { id: u.id, name: u.name });
  });

  socket.on('react', (emoji) => {
    const r = room(), u = user();
    if (!r || !u || !REACTIONS.includes(emoji)) return;
    io.to(r.id).emit('react', { emoji, name: u.name });
  });

  // ----- search & browse -----
  socket.on('search', async (q, ack) => {
    if (typeof ack !== 'function') return;
    if (room() && !canControl()) return ack({ ok: false, error: 'Only the room leader can search.' });
    q = String(q || '').slice(0, 100).trim();
    if (!q) return ack({ ok: true, results: [] });
    try { ack({ ok: true, results: await searchYouTube(q) }); }
    catch (e) { ack({ ok: false, error: e.message || 'Search failed' }); }
  });

  socket.on('listRooms', (ack) => {
    if (typeof ack !== 'function') return;
    ack([...rooms.values()]
      .filter((r) => r.isPublic && r.current && r.users.size > 0)
      .sort((a, b) => b.users.size - a.users.size)
      .slice(0, 30)
      .map((r) => ({
        id: r.id, name: r.name, locked: !!r.passwordHash,
        current: { videoId: r.current.videoId, title: r.current.title },
        count: r.users.size,
        users: [...r.users.values()].slice(0, 4).map(({ name, hue }) => ({ name, hue })),
      })));
  });

  // ----- queue & playback (leader, or everyone in "everyone" mode) -----
  socket.on('add', controlOnly(async (r, u, input, opts, ack) => {
    if (typeof opts === 'function') { ack = opts; opts = {}; }
    ack = ack || (() => {}); opts = opts || {};
    const { videoId, list } = parseUrl(input);

    if (!videoId && list) return importPlaylist(r, u, list, ack);
    if (!videoId) return ack({ ok: false, error: 'That is not a valid YouTube link.' });
    if (r.queue.length >= MAX_QUEUE) return ack({ ok: false, error: 'The queue is full.' });

    const info = await fetchInfo(videoId);
    const item = newItem({ videoId, title: info?.title || opts.title, author: info?.author || opts.author, duration: opts.duration }, u.name);
    if (opts.playNow || !r.current) setCurrent(r, item);
    else r.queue.push(item);
    ack({ ok: true });
    system(r, opts.playNow ? `${u.name} is now playing "${item.title}"` : `${u.name} added "${item.title}"`);
    broadcast(r);
  }));

  async function importPlaylist(r, u, list, ack) {
    try {
      const { title, videos } = await fetchPlaylist(list);
      if (!videos.length) return ack({ ok: false, error: 'That playlist is empty or private.' });
      const space = MAX_QUEUE - r.queue.length;
      const items = videos.slice(0, Math.max(0, space)).map((v) => newItem(v, u.name));
      if (!items.length) return ack({ ok: false, error: 'The queue is full.' });
      const count = items.length;
      if (!r.current) setCurrent(r, items.shift());
      r.queue.push(...items);
      ack({ ok: true, count });
      system(r, `${u.name} imported ${count} videos from "${title}"`);
      broadcast(r);
    } catch {
      ack({ ok: false, error: 'Could not load that playlist.' });
    }
  }

  socket.on('importPlaylist', controlOnly((r, u, input, ack = () => {}) => {
    const { list } = parseUrl(input);
    if (!list) return ack({ ok: false, error: 'That link has no playlist in it.' });
    importPlaylist(r, u, list, ack);
  }));

  socket.on('play', controlOnly((r, u, position) => { if (r.current) { setPlayback(r, true, position); broadcast(r); } }));
  socket.on('pause', controlOnly((r, u, position) => { if (r.current) { setPlayback(r, false, position); broadcast(r); } }));
  socket.on('seek', controlOnly((r, u, position) => { if (r.current) { setPlayback(r, r.playing, position); broadcast(r); } }));

  socket.on('next', controlOnly((r, u) => {
    if (!r.current) return;
    system(r, `${u.name} skipped "${r.current.title}"`);
    const rep = r.repeat; if (rep === 'one') r.repeat = 'off'; // skipping should actually move on
    startNext(r); r.repeat = rep;
    broadcast(r);
  }));

  socket.on('playNow', controlOnly((r, u, key) => {
    const i = r.queue.findIndex((q) => q.key === key);
    if (i < 0) return;
    const [item] = r.queue.splice(i, 1);
    setCurrent(r, item); broadcast(r);
  }));

  socket.on('replay', controlOnly((r, u, videoId) => {
    const h = r.history.find((x) => x.videoId === videoId);
    if (!h) return;
    setCurrent(r, { ...h, key: crypto.randomUUID(), addedBy: u.name });
    system(r, `${u.name} replayed "${h.title}"`);
    broadcast(r);
  }));

  socket.on('remove', controlOnly((r, u, key) => { r.queue = r.queue.filter((q) => q.key !== key); broadcast(r); }));
  socket.on('clearQueue', controlOnly((r, u) => { r.queue = []; system(r, `${u.name} cleared the queue`); broadcast(r); }));

  socket.on('move', controlOnly((r, u, key, to) => {
    const from = r.queue.findIndex((q) => q.key === key);
    to = Math.max(0, Math.min(r.queue.length - 1, Number(to) | 0));
    if (from < 0 || from === to) return;
    const [item] = r.queue.splice(from, 1);
    r.queue.splice(to, 0, item);
    broadcast(r);
  }));

  socket.on('shuffle', controlOnly((r, u) => {
    for (let i = r.queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [r.queue[i], r.queue[j]] = [r.queue[j], r.queue[i]];
    }
    system(r, `${u.name} shuffled the queue 🔀`);
    broadcast(r);
  }));

  socket.on('setRepeat', controlOnly((r, u, mode) => {
    if (!['off', 'one', 'all'].includes(mode)) return;
    r.repeat = mode; broadcast(r);
  }));

  // Players report the real video length; the server uses it to move on even if no 'ended' arrives.
  socket.on('duration', (key, d) => {
    const r = room();
    d = Number(d);
    if (!r?.current || r.current.key !== key || !(d > 0) || d > 24 * 3600) return;
    r.current.durationSec = d;
  });

  // Any client may report the end of the current video; only the first report counts.
  socket.on('ended', (key) => {
    const r = room();
    if (!r?.current || r.current.key !== key) return;
    startNext(r); broadcast(r);
  });

  // ----- leader-only room management -----
  socket.on('updateSettings', leaderOnly((r, u, s = {}, ack = () => {}) => {
    const changes = [];
    if (typeof s.name === 'string' && s.name.trim().slice(0, 40) !== r.name) {
      r.name = s.name.trim().slice(0, 40); changes.push(r.name ? `renamed the room to "${r.name}"` : 'cleared the room name');
    }
    if (typeof s.isPublic === 'boolean' && s.isPublic !== r.isPublic) {
      r.isPublic = s.isPublic; changes.push(`made the room ${r.isPublic ? 'public 🌐' : 'private 🔒'}`);
    }
    if (['leader', 'everyone'].includes(s.mode) && s.mode !== r.mode) {
      r.mode = s.mode; changes.push(r.mode === 'everyone' ? 'let everyone control playback 🎛️' : 'made playback leader-only 👑');
    }
    if (s.password === null && r.passwordHash) { r.passwordHash = null; changes.push('removed the room password 🔓'); }
    else if (typeof s.password === 'string' && s.password.trim()) {
      r.passwordHash = hash(s.password.trim().slice(0, 64));
      r.members = new Set([...r.users.values()].map((x) => x.clientId)); // current people stay allowed
      changes.push('locked the room with a password 🔐');
    }
    changes.forEach((c) => system(r, `${u.name} ${c}`));
    ack({ ok: true });
    broadcast(r);
  }));

  socket.on('transfer', leaderOnly((r, u, targetId) => {
    const target = r.users.get(targetId);
    if (!target || target.clientId === u.clientId) return;
    setLeader(r, target);
    system(r, `👑 ${u.name} made ${target.name} the leader`);
    broadcast(r);
  }));

  socket.on('kick', leaderOnly((r, u, targetId) => {
    const target = r.users.get(targetId);
    if (!target || target.clientId === u.clientId) return;
    r.banned.add(target.clientId);
    r.members.delete(target.clientId);
    // Remove every tab this person has open in the room.
    for (const [sid, x] of [...r.users]) {
      if (x.clientId !== target.clientId) continue;
      const s = io.sockets.sockets.get(sid);
      s?.emit('kicked');
      s?.data.leave?.(true);
    }
    system(r, `${u.name} removed ${target.name} from the room`);
    broadcast(r);
  }));

  // ----- leaving -----
  function leave(silent = false) {
    if (!socket.data.room) return;
    const r = room(), u = user();
    socket.leave(socket.data.room);
    socket.data.room = null;
    if (!r) return;
    r.users.delete(socket.id);
    if (u && !isOnline(r, u.clientId)) {
      if (!silent) system(r, `${u.name} left the room`);
      if (r.leader === u.clientId) {
        clearTimeout(r.leaderTimer);
        r.leaderTimer = setTimeout(() => {
          r.leaderTimer = null;
          if (isOnline(r, r.leader)) return;
          const next = r.users.values().next().value;
          if (next) { setLeader(r, next); system(r, `👑 ${next.name} is now the leader`); }
          broadcast(r);
        }, LEADER_GRACE_MS);
      }
    }
    broadcast(r);
    if (r.users.size === 0) {
      r.cleanup = setTimeout(() => { if (r.users.size === 0) { clearTimeout(r.leaderTimer); rooms.delete(r.id); } }, 10 * 60 * 1000);
    }
  }
  socket.data.leave = leave;

  socket.on('leave', () => leave());
  socket.on('disconnect', () => leave());
});

// Watchdog: if a video has run past its end (e.g. every phone lost connection right as it ended,
// or the only viewer's phone was asleep), move the room on by itself.
setInterval(() => {
  for (const r of rooms.values()) {
    const c = r.current;
    if (c && r.playing && c.durationSec > 0 && posOf(r) > c.durationSec + 2) {
      startNext(r);
      broadcast(r);
    }
  }
}, 1000);

server.listen(PORT, () => {
  console.log(`SyncWave running at http://localhost:${PORT}`);
});
