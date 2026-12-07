/* SyncWave client */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const fmt = (t) => { t = Math.max(0, Math.floor(t || 0)); const h = t / 3600 | 0, m = (t % 3600) / 60 | 0, s = t % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
const thumb = (id, q = 'mqdefault') => `https://i.ytimg.com/vi/${id}/${q}.jpg`;
const isLink = (v) => /^https?:\/\//i.test(v) || /^[\w-]{11}$/.test(v);
const timeStr = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const REACTIONS = ['❤️', '😂', '🔥', '👏', '😮', '🎉'];
const CHIPS = ['🔥 Trending songs', '🎬 Tamil hits', '💃 Bollywood songs', '🎤 English pop', '☕ Lofi beats', '🍿 Movie trailers', '🎹 Anirudh songs', '😂 Comedy'];
const EMOJIS = '😀 😂 🤣 😊 😍 🥰 😘 😎 🤩 🥳 😭 😢 😡 🤯 😱 🤔 🙄 😴 🤤 😇 👍 👎 👏 🙌 🙏 💪 👀 🫶 ❤️ 💔 🔥 ✨ 🎉 🎶 🎵 🎧 🍿 🥤 💯 ✅'.split(' ');

// ======================= device setup =======================
const root = document.documentElement;
// Lite mode for older / low-power phones: turns off blur, big shadows and decorative animations.
const lowEnd = (navigator.deviceMemory && navigator.deviceMemory <= 3) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4)
  || matchMedia('(prefers-reduced-motion: reduce)').matches;
if (lowEnd) root.classList.add('lite');
// Real visible height (older mobile browsers don't support 100dvh and the URL bar changes the height).
function setAppHeight() { root.style.setProperty('--app-h', window.innerHeight + 'px'); }
setAppHeight();
window.addEventListener('resize', setAppHeight);
const mobileMQ = matchMedia('(max-width: 820px), (max-width: 950px) and (max-height: 500px) and (orientation: landscape)');
const touchMQ = matchMedia('(pointer: coarse)');
const isMobile = () => mobileMQ.matches;

const socket = io();
const clientId = sessionStorage.getItem('sw-client') || (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
sessionStorage.setItem('sw-client', clientId);

let myName = localStorage.getItem('sw-name') || '';
let state = null, me = null, roomId = null, pendingStart = null;
let player = null, playerReady = false, loadedKey = null, dragging = false, stuckTicks = 0;
let musicMode = localStorage.getItem('sw-music') === '1';
let reportedDur = null, endedTicks = 0;
let roomsTimer = null, unread = 0, activeTab = 'chat', lastMsg = null;

const amLeader = () => !!state?.users?.find((u) => u.id === me)?.isLeader;
const canControl = () => !!state && (state.mode === 'everyone' || amLeader());
function needControl() {
  if (canControl()) return false;
  toast(`Only the leader${state?.leaderName ? ' (' + state.leaderName + ')' : ''} can do that`);
  return true;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}
function randomRoom() {
  const w = ['chill', 'lofi', 'vibe', 'beat', 'wave', 'tune', 'echo', 'neon', 'sunny', 'cosmic', 'groove', 'mellow'];
  return w[Math.random() * w.length | 0] + '-' + Math.random().toString(36).slice(2, 6);
}
const cleanRoom = (v) => v.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
function avatar(name, hue) {
  const a = el('div', 'avatar', (name[0] || '?').toUpperCase());
  a.style.background = `hsl(${hue} 62% 48%)`;
  a.title = name;
  return a;
}
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }

// Short notification sound (no audio file needed).
let audioCtx = null;
function ding() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, audioCtx.currentTime);
    o.frequency.exponentialRampToValueAtTime(1320, audioCtx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, audioCtx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.35);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.4);
  } catch { /* sound is optional */ }
}

// ======================= nickname =======================
function askName(then) {
  $('#nameInput').value = myName;
  $('#nameError').textContent = '';
  openModal('#nameModal');
  setTimeout(() => $('#nameInput').focus(), 50);
  askName.then = then;
}
function saveName() {
  const v = $('#nameInput').value.trim();
  if (!v) { $('#nameError').textContent = 'Please enter a nickname.'; return; }
  myName = v; localStorage.setItem('sw-name', v);
  $('#meChip').textContent = '👤 ' + v;
  closeModal('#nameModal');
  const then = askName.then; askName.then = null; then?.();
}
$('#nameSave').onclick = saveName;
$('#nameInput').addEventListener('keydown', (e) => e.key === 'Enter' && saveName());
$('#meChip').onclick = () => askName();

// ======================= routing =======================
function route() {
  const r = new URLSearchParams(location.search).get('room');
  if (r) enterRoom(cleanRoom(r), null, false);
  else showHome(false);
}
window.addEventListener('popstate', route);

function showScreen(id) {
  const e = $(id);
  e.classList.remove('hidden', 'screen-in');
  void e.offsetWidth; // restart the animation
  e.classList.add('screen-in');
}

function leaveRoom() {
  if (!roomId) return;
  socket.emit('leave');
  roomId = null; state = null; me = null; lastMsg = null;
  resetPlayer();
}

function showHome(push = true) {
  leaveRoom();
  closeModal('#pwModal'); closeModal('#settingsModal');
  if (push) history.pushState(null, '', location.pathname);
  document.title = 'SyncWave — watch & listen together';
  $('#room').classList.add('hidden');
  showScreen('#home');
  loadPublicRooms();
  clearInterval(roomsTimer); roomsTimer = setInterval(loadPublicRooms, 5000);
}

function enterRoom(id, start, push = true) {
  if (!myName) return askName(() => enterRoom(id, start, push));
  clearInterval(roomsTimer);
  if (roomId && roomId !== id) leaveRoom();
  roomId = id; pendingStart = start || null;
  if (push) history.pushState(null, '', '?room=' + id);
  $('#home').classList.add('hidden');
  showScreen('#room');
  sig = {};
  if (isMobile()) setTab('queue');
  $('#roomCode').textContent = id;
  $('#roomName').textContent = 'Joining…';
  $('#messages').innerHTML = ''; lastMsg = null;
  closeBrowse();
  emitJoin();
}

function emitJoin(password) {
  if (!socket.connected || !roomId) return; // the 'connect' handler joins
  socket.emit('join', { room: roomId, name: myName, clientId, password }, (res) => {
    if (!res?.ok) {
      if (res?.needPassword) {
        $('#pwError').textContent = password ? res.error : '';
        $('#pwInput').value = '';
        openModal('#pwModal'); setTimeout(() => $('#pwInput').focus(), 50);
        return;
      }
      toast(res?.error || 'Could not join');
      return showHome();
    }
    closeModal('#pwModal');
    me = res.you;
    $('#messages').innerHTML = ''; lastMsg = null;
    res.messages.forEach((m) => renderMessage(m, true));
    scrollChat(true);
    const start = pendingStart; pendingStart = null;
    if (start?.videoId) addVideo(start.videoId, { playNow: true, title: start.title, author: start.author, duration: start.duration });
    else if (start?.link) addVideo(start.link, {});
  });
}
$('#pwSubmit').onclick = () => { const v = $('#pwInput').value; if (v) emitJoin(v); };
$('#pwInput').addEventListener('keydown', (e) => e.key === 'Enter' && $('#pwSubmit').click());
$('#pwCancel').onclick = () => { closeModal('#pwModal'); showHome(); };

socket.on('connect', () => { if (roomId) emitJoin(); });
socket.on('disconnect', () => roomId && toast('Connection lost — reconnecting…'));
socket.on('kicked', () => { toast('You were removed from the room by the leader'); showHome(); });

// ======================= home =======================
CHIPS.forEach((c) => {
  const b = el('button', 'chip', c);
  const q = c.replace(/^\S+\s/, '');
  b.onclick = () => { $('#homeSearchInput').value = q; homeSearch(q); };
  $('#chips').append(b);
});

$('#homeSearch').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#homeSearchInput').value.trim(); if (!v) return;
  if (isLink(v)) { enterRoom(randomRoom(), { link: v }); $('#homeSearchInput').value = ''; return; }
  homeSearch(v);
};
function homeSearch(q) {
  $('#homeResultsWrap').classList.remove('hidden');
  $('#publicWrap').classList.add('hidden');
  $('#chips').classList.add('hidden');
  runSearch(q, $('#homeResults'), $('#homeResultsTitle'), { onPlay: (r) => enterRoom(randomRoom(), r) });
}
$('#homeBack').onclick = () => {
  $('#homeResultsWrap').classList.add('hidden');
  $('#publicWrap').classList.remove('hidden');
  $('#chips').classList.remove('hidden');
  $('#homeSearchInput').value = '';
};
$('#codeForm').onsubmit = (e) => {
  e.preventDefault();
  const v = cleanRoom($('#codeInput').value.trim());
  if (v) { $('#codeInput').value = ''; enterRoom(v); }
};
$('#newRoomBtn').onclick = () => enterRoom(randomRoom());

function loadPublicRooms() {
  socket.emit('listRooms', (rooms) => {
    const box = $('#publicRooms'); box.innerHTML = '';
    if (!rooms?.length) {
      box.append(el('div', 'no-rooms', 'No live rooms right now — search for something above and start one! 🎉'));
      return;
    }
    rooms.forEach((r) => {
      const card = el('div', 'room-card');
      const t = el('div', 'rc-thumb');
      const img = el('img'); img.src = thumb(r.current.videoId); img.loading = 'lazy';
      t.append(img, el('span', 'live-pill', 'LIVE'));
      const info = el('div', 'rc-info');
      const top = el('div');
      top.append(el('div', 'rc-name', (r.locked ? '🔒 ' : '') + (r.name || 'Room ' + r.id)), el('div', 'rc-title', r.current.title));
      const avs = el('div', 'rc-avatars');
      r.users.forEach((u) => avs.append(avatar(u.name, u.hue)));
      if (r.count > r.users.length) avs.append(el('span', 'rc-more', '+' + (r.count - r.users.length)));
      info.append(top, avs);
      card.append(t, info);
      card.onclick = () => enterRoom(r.id);
      box.append(card);
    });
  });
}

// ======================= search results =======================
let searchSeq = 0;
function skeletons(list, n = 5) {
  list.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const s = el('li', 'skeleton');
    const lines = el('div', 's-lines');
    lines.append(el('div', 's-line shimmer'), el('div', 's-line shimmer'), el('div', 's-line shimmer'));
    lines.children[1].style.width = '60%'; lines.children[2].style.width = '35%';
    s.append(el('div', 's-thumb shimmer'), lines);
    list.append(s);
  }
}
function runSearch(q, list, titleEl, { onPlay, onQueue }) {
  const seq = ++searchSeq;
  skeletons(list);
  if (titleEl) titleEl.textContent = `Results for "${q}"`;
  socket.emit('search', q, (res) => {
    if (seq !== searchSeq) return;
    list.innerHTML = '';
    if (!res?.ok) { list.append(el('li', 'yt-loading', res?.error || 'Search failed — try again')); return; }
    if (!res.results.length) { list.append(el('li', 'yt-loading', 'No results 😕')); return; }
    res.results.forEach((r) => {
      const li = el('li', 'yt-item');
      const t = el('div', 'yt-thumb');
      const img = el('img'); img.src = thumb(r.videoId); img.loading = 'lazy';
      t.append(img, el('span', 'dur', r.duration));
      const info = el('div', 'yt-info');
      info.append(el('div', 'yt-title', r.title), el('div', 'yt-meta', r.author), el('div', 'yt-meta', [r.views, r.published].filter(Boolean).join(' • ')));
      li.append(t, info);
      if (onQueue) {
        const qb = el('button', 'btn ghost sm queue-btn', '+ Queue'); qb.title = 'Add to Up next';
        qb.onclick = (e) => { e.stopPropagation(); onQueue(r); qb.textContent = '✓ Queued'; qb.disabled = true; };
        li.append(qb);
      }
      li.onclick = () => onPlay(r);
      list.append(li);
    });
  });
}

// ======================= room: browse & add =======================
function openBrowse(q) {
  if (needControl()) return;
  $('#browse').classList.remove('hidden');
  $('#browseInput').value = q || '';
  if (q) browseSearch(q); else $('#browseInput').focus();
}
function closeBrowse() { $('#browse').classList.add('hidden'); }
function browseSearch(q) {
  runSearch(q, $('#browseResults'), null, {
    onPlay: (r) => { addVideo(r.videoId, { playNow: true, title: r.title, author: r.author, duration: r.duration }); closeBrowse(); },
    onQueue: (r) => addVideo(r.videoId, { title: r.title, author: r.author, duration: r.duration }),
  });
}
$('#browseBack').onclick = closeBrowse;
$('#browseForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#browseInput').value.trim(); if (!v) return;
  if (isLink(v)) { addVideo(v, { playNow: !state?.current }); closeBrowse(); return; }
  browseSearch(v);
};
$('#roomSearch').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#roomSearchInput').value.trim(); if (!v || needControl()) return;
  $('#roomSearchInput').value = '';
  if (isLink(v)) return addVideo(v);
  openBrowse(v);
};
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  closeBrowse(); $('#emojiPicker').classList.add('hidden');
  if (!$('#settingsModal').classList.contains('hidden')) closeModal('#settingsModal');
});

function addVideo(input, opts = {}) {
  const importing = /[?&]list=/.test(input) && !/[?&]v=/.test(input);
  if (importing) toast('📥 Importing playlist…');
  socket.emit('add', input, opts, (res) => {
    if (!res?.ok) return toast(res?.error || 'Could not add that video.');
    toast(res.count ? `📥 Added ${res.count} videos from the playlist` : opts.playNow ? '▶ Playing now for everyone' : '✓ Added to Up next');
  });
}

// queue tools
$('#shuffleBtn').onclick = () => !needControl() && state.queue.length > 1 && socket.emit('shuffle');
$('#clearBtn').onclick = () => { if (!needControl() && state.queue.length && confirm('Clear the whole queue?')) socket.emit('clearQueue'); };
$('#importBtn').onclick = () => {
  if (needControl()) return;
  const link = prompt('Paste a YouTube playlist link:\n(e.g. https://www.youtube.com/playlist?list=...)');
  if (!link) return;
  toast('📥 Importing playlist…');
  socket.emit('importPlaylist', link.trim(), (res) => toast(res?.ok ? `📥 Added ${res.count} videos from the playlist` : res?.error || 'Could not import'));
};

// ======================= room top bar & settings =======================
$('#homeBtn').onclick = () => showHome();
$('#copyLink').onclick = async () => {
  const link = location.origin + location.pathname + '?room=' + roomId;
  try { await navigator.clipboard.writeText(link); toast('🔗 Invite link copied — send it to your friends!'); }
  catch { prompt('Copy this invite link:', link); }
};

function applyMode() {
  $('#modeBtn').textContent = musicMode ? '🎬' : '🎧';
  $('#modeBtn').title = musicMode ? 'Switch to video mode' : 'Switch to music mode (album art)';
  $('#audioArt').classList.toggle('hidden', !musicMode || !state?.current);
}
$('#modeBtn').onclick = () => { musicMode = !musicMode; localStorage.setItem('sw-music', musicMode ? '1' : '0'); applyMode(); };

let settingsDraft = {};
function segSet(id, v) { $$(`${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === v)); }
$$('#setMode button').forEach((b) => b.onclick = () => { settingsDraft.mode = b.dataset.v; segSet('#setMode', b.dataset.v); });
$$('#setPublic button').forEach((b) => b.onclick = () => { settingsDraft.isPublic = b.dataset.v === '1'; segSet('#setPublic', b.dataset.v); });
$('#settingsBtn').onclick = () => {
  if (!amLeader()) return;
  settingsDraft = { mode: state.mode, isPublic: state.isPublic };
  $('#setName').value = state.name || '';
  $('#setPassword').value = '';
  segSet('#setMode', state.mode); segSet('#setPublic', state.isPublic ? '1' : '0');
  $('#removePw').classList.toggle('hidden', !state.locked);
  $('#pwStatus').textContent = state.locked ? '🔐 This room is locked. People already inside stay in.' : 'No password — anyone with the link can join.';
  openModal('#settingsModal');
};
$('#removePw').onclick = () => { settingsDraft.password = null; $('#removePw').classList.add('hidden'); $('#pwStatus').textContent = 'Password will be removed when you save.'; };
$('#setCancel').onclick = () => closeModal('#settingsModal');
$('#setSave').onclick = () => {
  const s = { ...settingsDraft, name: $('#setName').value };
  const pw = $('#setPassword').value.trim(); if (pw) s.password = pw;
  socket.emit('updateSettings', s, (res) => { if (res?.ok) { closeModal('#settingsModal'); toast('✓ Settings saved'); } else toast(res?.error || 'Could not save'); });
};

// ======================= YouTube player & sync =======================
window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('player', {
    width: '100%', height: '100%',
    playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, iv_load_policy: 3, fs: 0, modestbranding: 1 },
    events: {
      onReady: () => { playerReady = true; player.setVolume(+$('#volume').value); sync(); },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.ENDED && state?.current && loadedKey === state.current.key) socket.emit('ended', loadedKey);
        if (e.data === YT.PlayerState.PLAYING) { stuckTicks = 0; $('#tapToSync').classList.add('hidden'); }
      },
      onError: () => {
        if (!state?.current) return;
        toast(`Can't play "${state.current.title}" (embedding disabled by owner) — skipping`);
        socket.emit('ended', state.current.key);
      },
    },
  });
};

function resetPlayer() {
  loadedKey = null; stuckTicks = 0;
  if (playerReady) player.stopVideo();
  $('#tapToSync').classList.add('hidden');
}
function expectedPos() {
  if (!state) return 0;
  return state.position + (state.playing ? (performance.now() - state.receivedAt) / 1000 : 0);
}
// Keep the local player matched to the room's shared state.
function sync() {
  if (!playerReady || !state) return;
  if (!state.current) { if (loadedKey) resetPlayer(); return; }
  const exp = expectedPos();
  const { videoId, key } = state.current;
  if (loadedKey !== key) {
    loadedKey = key; stuckTicks = 0;
    if (state.playing) player.loadVideoById({ videoId, startSeconds: exp });
    else player.cueVideoById({ videoId, startSeconds: exp });
    return;
  }
  const ps = player.getPlayerState();
  // Tell the server the real length once per video (lets it advance even if 'ended' gets lost).
  const dur = player.getDuration ? player.getDuration() : 0;
  if (dur > 0 && reportedDur !== key) { reportedDur = key; socket.emit('duration', key, dur); }
  if (ps === YT.PlayerState.ENDED) {
    // Our video ended but the room still shows it playing: the 'ended' message may have been lost
    // (e.g. mobile data dropped). Send it again every few seconds.
    if (state.playing && ++endedTicks % 3 === 0) socket.emit('ended', key);
    return;
  }
  endedTicks = 0;
  const drift = Math.abs((player.getCurrentTime() || 0) - exp);
  if (state.playing) {
    if (ps !== YT.PlayerState.PLAYING && ps !== YT.PlayerState.BUFFERING) {
      player.playVideo();
      if (++stuckTicks >= 3) $('#tapToSync').classList.remove('hidden'); // autoplay blocked
    } else if (ps === YT.PlayerState.PLAYING && drift > 1.5) player.seekTo(exp, true);
  } else {
    if (ps === YT.PlayerState.PLAYING || ps === YT.PlayerState.BUFFERING) player.pauseVideo();
    else if (drift > 1) {
      if (ps === YT.PlayerState.PAUSED) player.seekTo(exp, true);
      else player.cueVideoById({ videoId, startSeconds: exp });
    }
  }
}
setInterval(sync, 1000);
$('#tapToSync').onclick = () => { $('#tapToSync').classList.add('hidden'); stuckTicks = 0; player?.playVideo(); setTimeout(sync, 500); };

// ======================= controls =======================
function paintRange(r) {
  const max = +r.max || 0;
  r.style.setProperty('--p', (max ? Math.min(100, (+r.value / max) * 100) : 0) + '%');
}
const curTime = () => (playerReady && player.getCurrentTime ? player.getCurrentTime() : expectedPos());
function togglePlay() {
  if (!state?.current || needControl()) return;
  socket.emit(state.playing ? 'pause' : 'play', curTime());
}
$('#playBtn').onclick = togglePlay;
$('#clickShield').onclick = togglePlay;
$('#nextBtn').onclick = () => state?.current && !needControl() && socket.emit('next');
$('#repeatBtn').onclick = () => {
  if (needControl()) return;
  const next = { off: 'all', all: 'one', one: 'off' }[state.repeat || 'off'];
  socket.emit('setRepeat', next);
  toast({ off: 'Repeat off', all: '🔁 Repeat queue', one: '🔂 Repeat this video' }[next]);
};

$('#seek').addEventListener('input', () => { dragging = true; paintRange($('#seek')); $('#curTime').textContent = fmt($('#seek').value); });
$('#seek').addEventListener('change', () => { dragging = false; if (!needControl()) socket.emit('seek', +$('#seek').value); });

let lastVol = 80;
$('#volume').addEventListener('input', () => {
  paintRange($('#volume'));
  const v = +$('#volume').value; if (!playerReady) return;
  player.setVolume(v); if (v > 0) { player.unMute(); lastVol = v; }
  $('#muteBtn').textContent = v === 0 ? '🔇' : '🔊';
});
$('#muteBtn').onclick = () => {
  const v = +$('#volume').value;
  $('#volume').value = v > 0 ? 0 : lastVol;
  $('#volume').dispatchEvent(new Event('input'));
};

setInterval(() => {
  if (document.hidden || !playerReady || !state?.current || dragging) return;
  const d = player.getDuration() || 0, t = Math.min(player.getCurrentTime() || 0, d || Infinity);
  $('#seek').max = d; $('#seek').value = t; paintRange($('#seek'));
  $('#curTime').textContent = fmt(t); $('#durTime').textContent = fmt(d);
}, lowEnd ? 1000 : 500);

document.addEventListener('keydown', (e) => {
  if (!roomId || ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.code === 'Space' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); }
});

// Fullscreen (turns phones sideways where supported). iPhones only allow fullscreen for plain videos, so hide it there.
const fsEl = $('#stage');
const canFs = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
$('#fsBtn').classList.toggle('hidden', !canFs);
$('#fsBtn').onclick = async () => {
  const inFs = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (inFs) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    await (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl);
    if (isMobile() && screen.orientation?.lock) screen.orientation.lock('landscape').catch(() => {});
  } catch { toast('Fullscreen is not available here'); }
};

// ======================= reactions =======================
REACTIONS.forEach((emoji) => {
  const b = el('button', null, emoji); b.title = 'React';
  b.onclick = () => socket.emit('react', emoji);
  $('#reactions').append(b);
});
socket.on('react', ({ emoji, name }) => {
  const f = el('div', 'float');
  f.append(el('span', null, emoji), el('small', null, name));
  f.style.left = 5 + Math.random() * 85 + '%';
  $('#reactionLayer').append(f);
  setTimeout(() => f.remove(), 2700);
});

// ======================= state rendering =======================
socket.on('state', (s) => {
  if (!roomId) return;
  state = { ...s, receivedAt: performance.now() };
  render();
  sync();
});

function render() {
  const c = state.current;
  const leader = amLeader(), control = canControl();

  // header
  $('#roomName').textContent = state.name || `Room ${roomId}`;
  const badges = $('#roomBadges'); badges.innerHTML = '';
  badges.append(el('span', 'pill', state.isPublic ? '🌐 Public' : '🔒 Private'));
  if (state.locked) badges.append(el('span', 'pill', '🔐 Locked'));
  if (state.mode === 'everyone') badges.append(el('span', 'pill', '🎛️ Everyone controls'));
  const stack = $('#topAvatars'); stack.innerHTML = '';
  state.users.slice(0, 5).forEach((u) => stack.append(avatar(u.name, u.hue)));
  if (state.users.length > 5) stack.append(el('span', 'more', '+' + (state.users.length - 5)));
  $('#settingsBtn').classList.toggle('hidden', !leader);

  // stage
  $('#stage').classList.toggle('playing', !!(c && state.playing));
  $('#emptyStage').classList.toggle('hidden', !!c);
  $('#emptyText').textContent = control ? 'Nothing playing — search for a video below 👇' : `Waiting for ${state.leaderName || 'the leader'} to pick something…`;
  $('#clickShield').classList.toggle('hidden', !c);
  $('#playBtn').textContent = state.playing ? '⏸' : '▶';
  $('#npTitle').textContent = c ? c.title : 'Nothing playing';
  $('#npSub').textContent = c ? [c.author, 'added by ' + c.addedBy].filter(Boolean).join(' · ') : '';
  if (c) {
    $('#artImg').src = thumb(c.videoId, 'hqdefault');
    $('#artBg').style.backgroundImage = `url(${thumb(c.videoId, 'hqdefault')})`;
  } else {
    $('#seek').value = 0; $('#seek').max = 0; paintRange($('#seek')); $('#curTime').textContent = $('#durTime').textContent = '0:00';
  }
  updateTitle();
  applyMode();

  // repeat button
  const rb = $('#repeatBtn');
  rb.textContent = state.repeat === 'one' ? '🔂' : '🔁';
  rb.classList.toggle('on', state.repeat !== 'off');
  rb.title = { off: 'Repeat: off', all: 'Repeat: whole queue', one: 'Repeat: this video' }[state.repeat];

  // permissions
  $$('.control-only').forEach((x) => x.classList.toggle('hidden', !control));
  if (!control) closeBrowse();
  $('#controls').classList.toggle('locked', !control);
  $('#clickShield').classList.toggle('locked', !control);
  $('#seek').disabled = !control;
  const banner = $('#leaderBanner'); banner.classList.toggle('hidden', control);
  if (!control) {
    banner.innerHTML = '';
    banner.append(el('strong', null, '👑 ' + (state.leaderName || 'The leader')), document.createTextNode(
      state.users.some((u) => u.isLeader)
        ? ' is the room leader — they pick and control what everyone watches. Ask them in chat!'
        : ' left — leadership will pass to someone in the room in a few seconds…'));
  }

  // Only rebuild lists whose content changed (play/pause/seek updates don't touch them).
  const touch = touchMQ.matches;
  const qSig = control + '|' + touch + '|' + state.queue.map((x) => x.key).join(',');
  if (qSig !== sig.queue) { sig.queue = qSig; renderQueue(control, touch); }
  const uSig = leader + '|' + state.users.map((u) => u.id + u.isLeader).join(',');
  if (uSig !== sig.users) { sig.users = uSig; renderUsers(leader); }
  const hSig = control + '|' + (state.current?.key || '') + '|' + state.history.map((x) => x.key).join(',');
  if (hSig !== sig.history) { sig.history = hSig; renderHistory(control); }
}
let sig = {};

let dragKey = null;
function renderQueue(control, touch) {
  const q = $('#queue'); q.innerHTML = '';
  $('#queueCount').textContent = $('#queueCount2').textContent = state.queue.length || '';
  if (!state.queue.length) {
    q.append(el('li', 'empty', control ? 'Queue is empty — search above to add videos or import a playlist' : 'Queue is empty'));
    return;
  }
  state.queue.forEach((item, i) => {
    const li = el('li');
    li.dataset.key = item.key;
    if (control && !touch) li.append(el('span', 'handle', '⋮⋮'));
    li.append(el('span', 'q-num', i + 1));
    const t = el('div', 'q-thumb');
    const img = el('img'); img.src = thumb(item.videoId); img.loading = 'lazy';
    t.append(img, el('span', 'dur', item.duration || ''));
    const meta = el('div', 'meta');
    meta.append(el('div', 't', item.title), el('div', 's', [item.author, 'added by ' + item.addedBy].filter(Boolean).join(' · ')));
    li.append(t, meta);
    if (control) {
      const play = el('button', 'mini', '▶'); play.title = 'Play now'; play.onclick = () => socket.emit('playNow', item.key);
      const rm = el('button', 'mini', '✕'); rm.title = 'Remove'; rm.onclick = () => socket.emit('remove', item.key);
      if (touch) { // phones: simple move up / down buttons instead of drag & drop
        const up = el('button', 'mini', '▲'); up.title = 'Move up'; up.disabled = i === 0;
        up.onclick = () => socket.emit('move', item.key, i - 1);
        const down = el('button', 'mini', '▼'); down.title = 'Move down'; down.disabled = i === state.queue.length - 1;
        down.onclick = () => socket.emit('move', item.key, i + 1);
        li.append(up, down, play, rm);
        q.append(li);
        return;
      }
      li.append(play, rm);
      // drag & drop reordering
      li.draggable = true;
      li.addEventListener('dragstart', (e) => { dragKey = item.key; li.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      li.addEventListener('dragend', () => { dragKey = null; $$('.queue li').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
      li.addEventListener('dragover', (e) => {
        if (!dragKey || dragKey === item.key) return;
        e.preventDefault();
        const after = e.offsetY > li.offsetHeight / 2;
        li.classList.toggle('drop-after', after); li.classList.toggle('drop-before', !after);
      });
      li.addEventListener('dragleave', () => li.classList.remove('drop-before', 'drop-after'));
      li.addEventListener('drop', (e) => {
        e.preventDefault();
        if (!dragKey || dragKey === item.key) return;
        const from = state.queue.findIndex((x) => x.key === dragKey);
        let to = i + (li.classList.contains('drop-after') ? 1 : 0);
        if (from < to) to--;
        socket.emit('move', dragKey, to);
      });
    }
    q.append(li);
  });
}

function renderUsers(leader) {
  const u = $('#users'); u.innerHTML = '';
  $('#userCount').textContent = state.users.length;
  [...state.users].sort((a, b) => b.isLeader - a.isLeader).forEach((user) => {
    const li = el('li');
    const nm = el('div', 'uname', user.name);
    if (user.id === me) nm.append(el('span', 'you', ' (you)'));
    const box = el('div', null); box.style.flex = '1'; box.style.minWidth = '0';
    box.append(nm);
    if (user.isLeader) box.append(el('div', 'role', '👑 Leader'));
    li.append(avatar(user.name, user.hue), box);
    if (leader && !user.isLeader) {
      const acts = el('div', 'actions');
      const mk = el('button', 'btn ghost', '👑 Make leader');
      mk.onclick = () => { if (confirm(`Make ${user.name} the leader? You will lose leader controls.`)) socket.emit('transfer', user.id); };
      const kick = el('button', 'btn ghost kick', 'Remove'); kick.title = 'Remove from room';
      kick.onclick = () => { if (confirm(`Remove ${user.name} from the room? They won't be able to rejoin.`)) socket.emit('kick', user.id); };
      acts.append(mk, kick);
      li.append(acts);
    }
    u.append(li);
  });
}

function renderHistory(control) {
  const h = $('#history'); h.innerHTML = '';
  const items = state.history.filter((x) => x.key !== state.current?.key);
  if (!items.length) { h.append(el('div', 'empty-note', 'Videos you play will show up here.')); return; }
  items.forEach((item) => {
    const li = el('li');
    const img = el('img'); img.src = thumb(item.videoId); img.loading = 'lazy';
    const meta = el('div', 'meta');
    meta.append(el('div', 't', item.title), el('div', 's', 'added by ' + item.addedBy));
    li.append(img, meta);
    if (control) {
      const rp = el('button', 'mini', '▶'); rp.title = 'Play again';
      rp.onclick = () => socket.emit('replay', item.videoId);
      li.append(rp);
    }
    h.append(li);
  });
}

// ======================= sidebar tabs =======================
$$('.tab').forEach((t) => t.onclick = () => setTab(t.dataset.tab));
function setTab(name) {
  if (name === 'queue' && !isMobile()) name = 'chat';
  activeTab = name;
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.tab-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === name));
  if (name === 'chat') { unread = 0; updateTitle(); scrollChat(true); setTimeout(() => $('#chatInput').focus(), 0); }
}

function updateTitle() {
  if (!roomId) return;
  const c = state?.current;
  $('#unreadDot').classList.toggle('hidden', !unread);
  document.title = (unread ? `(${unread}) ` : '') + (c ? (state.playing ? '▶ ' : '') + c.title : 'SyncWave') + ' — SyncWave';
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && activeTab === 'chat') { unread = 0; updateTitle(); }
});

// Phones: move search + queue into the "Up next" tab; desktop: back under the player.
function placeQueue() {
  const home = $('#queueHome');
  if (isMobile()) { if (home.parentElement !== $('.queue-pane')) $('.queue-pane').append(home); }
  else if (home.parentElement !== $('#stageCol')) { $('#stageCol').insertBefore(home, $('#browse')); if (activeTab === 'queue') setTab('chat'); }
}
placeQueue();
mobileMQ.addEventListener ? mobileMQ.addEventListener('change', placeQueue) : mobileMQ.addListener(placeQueue);

// ======================= chat =======================
function scrollChat(force) {
  const list = $('#messages');
  if (force || list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight;
}
const mentionsMe = (text) => {
  const t = text.toLowerCase(), n = myName.toLowerCase();
  return t.includes('@' + n) || t.includes('@' + n.split(' ')[0]);
};
function renderMessage(m, fromHistory = false) {
  const list = $('#messages');
  if (m.system) {
    const li = el('li', 'system'); li.append(el('span', null, m.text)); li.title = timeStr(m.ts);
    list.append(li); lastMsg = null;
  } else {
    const cont = lastMsg && lastMsg.userId === m.userId && m.ts - lastMsg.ts < 120000;
    const mine = m.userId === me;
    const mention = !mine && mentionsMe(m.text);
    const li = el('li', [cont ? 'cont' : '', mention ? 'mention' : ''].join(' ').trim());
    const body = el('div', 'body');
    if (!cont) {
      const head = el('div', 'head');
      const name = el('span', 'name', m.name + (m.isLeader ? ' 👑' : '')); name.style.color = `hsl(${m.hue} 75% 70%)`;
      head.append(name, el('span', 'ts', timeStr(m.ts)));
      body.append(head);
    }
    const text = el('div', 'text');
    m.text.split(/(@[^\s@]+)/g).forEach((part) => text.append(part.startsWith('@') ? el('span', 'at', part) : document.createTextNode(part)));
    body.append(text);
    li.append(avatar(m.name, m.hue), body);
    list.append(li);
    lastMsg = m;
    while (list.childElementCount > 200) list.firstElementChild.remove();
    typingUsers.delete(m.userId); renderTyping();

    if (!fromHistory && !mine) {
      if (activeTab !== 'chat' || document.hidden) { unread++; updateTitle(); }
      if (mention || document.hidden) ding();
      if (mention && activeTab !== 'chat') toast(`💬 ${m.name} mentioned you`);
    }
  }
  if (!fromHistory) scrollChat(m.userId === me);
}
socket.on('chat', (m) => roomId && renderMessage(m));

$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#chatInput').value.trim(); if (!v) return;
  socket.emit('chat', v); $('#chatInput').value = '';
  $('#emojiPicker').classList.add('hidden');
};

// typing indicator
let lastTypingSent = 0;
$('#chatInput').addEventListener('input', () => {
  if (Date.now() - lastTypingSent > 2000) { lastTypingSent = Date.now(); socket.emit('typing'); }
});
const typingUsers = new Map();
socket.on('typing', ({ id, name }) => { typingUsers.set(id, { name, until: Date.now() + 3500 }); renderTyping(); });
function renderTyping() {
  const now = Date.now();
  for (const [id, t] of typingUsers) if (t.until < now) typingUsers.delete(id);
  const names = [...typingUsers.values()].map((t) => t.name);
  $('#typing').textContent = !names.length ? '' : names.length === 1 ? `${names[0]} is typing…`
    : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : 'Several people are typing…';
}
setInterval(renderTyping, 1000);

// emoji picker
EMOJIS.forEach((em) => {
  const b = el('button', null, em); b.type = 'button';
  b.onclick = () => { const i = $('#chatInput'); i.value += em; i.focus(); };
  $('#emojiPicker').append(b);
});
$('#emojiBtn').onclick = (e) => { e.stopPropagation(); $('#emojiPicker').classList.toggle('hidden'); };
document.addEventListener('click', (e) => { if (!e.target.closest('#emojiPicker, #emojiBtn')) $('#emojiPicker').classList.add('hidden'); });

// ======================= start =======================
if (myName) { $('#meChip').textContent = '👤 ' + myName; route(); }
else askName(route);

paintRange($('#volume'));
