/* ============================================
   FULLBAN SEQ-TRAK — Main App v9p
   MAIN MIX (mixer + sound), LAUNCH + SEQ (clips, 64 pads, chords, piano roll), DX, FX, M-ONE
   ============================================ */

(async function () {
  'use strict';

  // ---- Page navigation ----
  const tabs = document.querySelectorAll('.tab');
  const pages = document.querySelectorAll('.page');

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.page;
      tabs.forEach(t => t.classList.toggle('active', t === tab));
      pages.forEach(p => {
        const show = p.id === `page-${target}`;
        p.classList.toggle('hidden', !show);
      });
    });
  });

  // ---- Helpers ----
  function sendCC(ch, cc, val) { MIDIManager.sendCC(ch, cc, val); }

  function makeSection(title, color, content) {
    const panel = document.createElement('div');
    panel.className = 'section-panel';
    const hdr = document.createElement('div');
    hdr.className = 'section-title';
    hdr.style.color = color || 'var(--fb-blue)';
    hdr.innerHTML = `<span class="dot" style="background:${color || 'var(--fb-blue)'}"></span>${title}`;
    panel.appendChild(hdr);
    if (typeof content === 'string') panel.innerHTML += content;
    else if (content) panel.appendChild(content);
    return panel;
  }

  function knobCC(label, ch, cc, def, color) {
    return { label, min: 0, max: 127, def: def || 0, cc, ch, color };
  }

  function onKnobCC(value, opts) {
    if (opts.cc !== undefined && opts.ch !== undefined) {
      sendCC(opts.ch, opts.cc, value);
    }
  }

  // ---- MIDI connection UI ----
  const midiBtn = document.getElementById('midi-btn');
  const midiOverlay = document.getElementById('midi-overlay');
  const midiDevicesEl = document.getElementById('midi-devices');
  const midiStatusText = document.getElementById('midi-status-text');

  midiBtn.addEventListener('click', () => {
    midiOverlay.classList.toggle('hidden');
    if (!midiOverlay.classList.contains('hidden')) scanDevices();
  });
  document.getElementById('midi-close').addEventListener('click', () => midiOverlay.classList.add('hidden'));
  document.getElementById('midi-scan').addEventListener('click', scanDevices);
  // Parameter Request for tempo (30 40 76) - verified in seqtrak-docs 02-sysex-format
  let tempoWait = null;
  document.getElementById('midi-tempo').addEventListener('click', () => {
    if (!MIDIManager.isConnected()) { midiStatusText.textContent = 'Not connected - tap a device first'; return; }
    midiStatusText.style.color = '';
    midiStatusText.textContent = 'Asking SEQTRAK for its tempo...';
    MIDIManager.send(new Uint8Array([0xF0,0x43,0x30,0x7F,0x1C,0x0C,0x30,0x40,0x76,0xF7]));
    clearTimeout(tempoWait);
    tempoWait = setTimeout(() => { midiStatusText.textContent = 'NO REPLY - messages from the app are not reaching the SEQTRAK'; midiStatusText.style.color = '#e04040'; }, 1500);
  });
  window.__fbTempoReply = (bpm) => {
    clearTimeout(tempoWait);
    midiStatusText.textContent = 'SEQTRAK replied: tempo ' + bpm + ' BPM - sending works!';
    midiStatusText.style.color = '#40c060';
  };
  setInterval(() => { const el = document.getElementById('midi-diag'); if (el) el.textContent = MIDIManager.diag(); }, 300);
  document.getElementById('midi-test').addEventListener('click', () => {
    if (!MIDIManager.isConnected()) { midiStatusText.textContent = 'Not connected - tap a device first'; return; }
    // C4 on SYNTH 1 (ch 8) for half a second
    // Sweep: C4 on channels 1..16, one every 700 ms, so you can hear which one plays
    let c = 0;
    const step = () => {
      if (c > 15) { midiStatusText.textContent = 'Sweep done - which channel played?'; return; }
      const ch = c;
      midiStatusText.textContent = 'Playing channel ' + (ch + 1) + ' of 16';
      MIDIManager.send(new Uint8Array([0x90 | ch, 60, 115]));
      setTimeout(() => MIDIManager.send(new Uint8Array([0x80 | ch, 60, 0])), 450);
      c++; setTimeout(step, 700);
    };
    step();
  });

  function scanDevices() {
    midiDevicesEl.innerHTML = '';
    const devices = MIDIManager.getDevices();
    midiStatusText.textContent = `Found ${devices.outputs.length} out / ${devices.inputs.length} in`;
    midiStatusText.style.color = '';
    if (devices.outputs.length === 0) {
      midiStatusText.textContent = 'No MIDI devices found. Connect SEQTRAK and tap Scan.';
      return;
    }
    devices.outputs.forEach(out => {
      const matchIn = devices.inputs.find(i => i.name === out.name || i.name.includes('SEQTRAK'));
      const btn = document.createElement('button');
      btn.className = 'midi-device-btn';
      btn.textContent = out.name + (matchIn ? ' ✓' : ' (out only)');
      if (out.name.toLowerCase().includes('seqtrak')) btn.style.borderColor = 'var(--fb-blue)';
      btn.onclick = function() {
        try {
          const inDev = matchIn || devices.inputs[0];
          MIDIManager.connect(
            inDev ? { id: inDev.id, name: inDev.name, port: inDev.port } : null,
            { id: out.id, name: out.name, port: out.port }
          );
          midiStatusText.textContent = 'Connected to ' + out.name + '!';
          midiStatusText.style.color = '#40c060';
          updateMidiStatus(true, out.name);
        } catch(e) {
          midiStatusText.textContent = 'Error: ' + e.message;
          midiStatusText.style.color = '#e04040';
        }
      };
      midiDevicesEl.appendChild(btn);
    });
  }

  function updateMidiStatus(connected, name) {
    midiBtn.classList.toggle('connected', connected);
    midiBtn.classList.toggle('disconnected', !connected);
    midiBtn.querySelector('.midi-label').textContent = connected ? (name || 'MIDI') : 'MIDI';
  }

  // ======================================================
  // SYNC REGISTRY — every control registers under its parameter key so
  // values coming back from the SEQTRAK move the right knob/fader.
  // ======================================================
  const soundNames = new Array(11).fill('');   // current sound name per part, read from the unit
  // ---- what each track is: type read from the unit (01 1p 3C), drum parts can be re-typed to SYNTH ----
  const trackType = SEQTRAK.TRACKS.map((t, p) => SEQTRAK.DEFAULT_TYPE(p));
  const groupOf = p => ({ 1: 'drum', 3: 'drum', 2: 'synth', 4: 'dx', 5: 'sampler' })[trackType[p]] || 'drum';
  const typeName = p => SEQTRAK.TYPE_NAMES[trackType[p]] || 'TRACK';
  const usesRoll = p => trackType[p] === 2 || p >= 7;          // event list (chords OK) vs drum step grid
  function typeIndex(p) { let n = 0; for (let i = 0; i <= p; i++) if (trackType[i] === trackType[p]) n++; return n; }
  function trackTitle(p) {                                         // e.g. 'SYNTH 3' (3rd synth-type track)
    const t = trackType[p], many = trackType.filter(x => x === t).length > 1;
    return typeName(p) + (many ? ' ' + typeIndex(p) : '');
  }
  function trackShort(p) {                                         // e.g. '3 SYN'
    const s = { 1: 'DRM', 2: 'SYN', 3: 'KIT', 4: 'DX', 5: 'SMP' }[trackType[p]] || 'TRK';
    return (p + 1) + ' ' + s;
  }
  const trackListeners = [];
  const onTracks = fn => trackListeners.push(fn);
  function tracksChanged() { trackListeners.forEach(fn => { try { fn(); } catch (e) { console.warn(e); } }); }
  function setTrackType(p, t) {
    if (!SEQTRAK.TYPE_NAMES[t] || trackType[p] === t) return;
    const was = trackType[p];
    trackType[p] = t; tracksChanged();
    if ((was === 1 || was === 3) && t === 2) askLib(p);          // v9p: a drum track just became a synth
  }
  // ---- v9p: which sound library a synth track browses - Yamaha's AWM2 presets or the installed M1 sounds ----
  const LIB_KEY = 'fbTrackLib';
  let trackLib = {}; try { trackLib = JSON.parse(localStorage.getItem(LIB_KEY) || '{}') || {}; } catch (e) { trackLib = {}; }
  const isM1Name = n => /^M1 /.test(String(n || ''));
  function libOf(p) { return trackLib[p] || (isM1Name(soundNames[p]) ? 'm1' : 'awm2'); }
  function setLib(p, lib, load) {
    trackLib[p] = lib; try { localStorage.setItem(LIB_KEY, JSON.stringify(trackLib)); } catch (e) {}
    if (lib === 'm1' && load && !isM1Name(soundNames[p]) && MIDIManager.isConnected()) {
      setM1Target(p); loadM1(M1_SOUNDS.getById(0));
    }
    if (p === selTrack) buildSound(p);
  }
  function stepM1(p, d) {
    const k = M1_SOUNDS.SOUNDS.findIndex(x => nameKey(x.name) === nameKey(soundNames[p]));
    const i = ((k < 0 ? (d > 0 ? -1 : 0) : k) + d + 100) % 100;
    setM1Target(p); loadM1(M1_SOUNDS.getById(i));
  }
  // ---- v9p: change a drum track's type from its mixer strip (01 33 00 part type; wire 1 DRUM, 2 SYNTH, 3 DRUM KIT).
  // DRUM and SYNTH verified on hardware (seqtrak-docs 13); DRUM KIT from the official app. It wipes that track's pattern. ----
  let typeMenuEl = null;
  function closeTypeMenu() { if (typeMenuEl) { typeMenuEl.remove(); typeMenuEl = null; } }
  document.addEventListener('pointerdown', e => { if (typeMenuEl && !typeMenuEl.contains(e.target)) closeTypeMenu(); }, true);
  function openTypeMenu(anchor, p) {
    closeTypeMenu();
    const m = document.createElement('div'); m.className = 'clip-menu type-menu';
    const opts = [[1, 'DRUM', 'one drum sound'], [3, 'DRUM KIT', '7 drum sounds on one track'], [2, 'SYNTH', 'play notes - AWM2 or M1']];
    m.innerHTML = `<div class="cm-t">TRACK ${p + 1} \u00b7 CHANGE TO</div>` +
      opts.map(([t, n, d]) => `<button data-t="${t}"${trackType[p] === t ? ' class="cur" disabled' : ''}>${trackType[p] === t ? '\u2713 ' : ''}${n} <small>${d}</small></button>`).join('') +
      `<div class="tm-warn">Changing wipes this track's pattern.</div>`;
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(6, Math.min(innerWidth - mw - 6, r.left + r.width / 2 - mw / 2)) + 'px';
    m.style.top = (r.bottom + mh + 6 < innerHeight ? r.bottom + 4 : Math.max(6, r.top - mh - 4)) + 'px';
    typeMenuEl = m;
    m.querySelectorAll('button[data-t]').forEach(b => b.onclick = () => {
      const t = +b.dataset.t;
      if (!MIDIManager.isConnected()) { b.innerHTML = 'Connect the SEQTRAK first'; return; }
      if (playing) { b.innerHTML = 'Stop playback first'; return; }
      if (!b.classList.contains('sure')) {
        m.querySelectorAll('button.sure').forEach(x => { x.classList.remove('sure'); });
        b.classList.add('sure'); b.innerHTML = `TAP AGAIN: make it ${opts.find(o => o[0] === t)[1]}`; return;
      }
      m.querySelectorAll('button[data-t]').forEach(x => x.disabled = true);
      b.innerHTML = 'Changing... (up to 5 s)';
      const ack = waitKey('sx:013301', 6000);
      MIDIManager.send(SEQTRAK.buildParamData([0x01, 0x33, 0x00], [p, t]));
      ack.then(async d => {
        const code = d && d.length >= 2 ? d[1] : null;
        if (code === 0) {
          clipHas[p].fill(null); steps[p].fill(null); rollEvents[p] = null;
          b.innerHTML = 'Done'; setTimeout(closeTypeMenu, 500);
          await readTypes(true);
        } else {
          b.innerHTML = code == null ? 'No answer from the SEQTRAK - is it on SEQTRAK OS 2.0?' : `The SEQTRAK said no (code ${code}) - stop playback and try again`;
          m.querySelectorAll('button[data-t]').forEach(x => x.disabled = x.classList.contains('cur'));
          b.classList.remove('sure');
          await readTypes(true);
        }
      });
    });
  }
  function stripTypeText(p) { return ({ 1: 'DRUM', 2: 'SYNTH', 3: 'KIT', 4: 'DX', 5: 'SAMPLER' }[trackType[p]] || '') + (p < 7 ? ' \u25be' : ''); }
  function askLib(p) {
    document.querySelectorAll('.lib-ask').forEach(e => e.remove());
    const m = document.createElement('div'); m.className = 'lib-ask';
    m.innerHTML = `<div class="la-box"><div class="la-q">${trackShort(p)} is now a synth track - which sounds?</div>
      <div class="la-opts"><button data-l="awm2"><b>AWM2</b><small>Yamaha's own</small></button>
      <button data-l="m1" class="la-m1"><b>M1</b><small>your installed M1 sounds</small></button></div>
      <div class="la-note">You can change this later on the track's sound panel.</div></div>`;
    m.querySelectorAll('button').forEach(b => b.onclick = () => { m.remove(); setLib(p, b.dataset.l, true); });
    m.addEventListener('pointerdown', e => { if (e.target === m) m.remove(); });
    document.body.appendChild(m);
  }
  const REG = new Map();              // key -> Set of widgets
  function reg(def, w) {
    const keys = [SEQTRAK.keyOf(def)];
    if (def.kind === 'sx' && def.rxcc !== undefined) keys.push(`cc:${def.rxch ?? (def.addr[1] & 0x0F)}:${def.rxcc}`);
    if (def.rd) { w._rdKey = sxKey(def.rd); w._rdConv = def.rdConv; keys.push(w._rdKey); }
    if (def.dec) { w._rdKey = keys[0]; w._rdConv = def.dec; }
    keys.forEach(k => { if (!REG.has(k)) REG.set(k, new Set()); REG.get(k).add(w); });
    w._keys = keys;
    return w;
  }
  function unreg(container) {
    container.querySelectorAll('.knob-wrap, .fb-fader').forEach(w => (w._keys || []).forEach(k => REG.get(k) && REG.get(k).delete(w)));
  }
  function applyIncoming(key, value, data) {
    const set = REG.get(key);
    if (!set) return false;
    const now = performance.now();
    // don't let the unit's echo of an older value pull a control back while (or just after) it's being moved
    set.forEach(w => {
      if (!document.body.contains(w) || (w._touched && now - w._touched < 700)) return;
      w.setValue(w._rdKey === key && w._rdConv && data ? w._rdConv(data) : value);
    });
    return true;
  }
  // v9o: a fast fader sweep sends ~128 values; keep only the newest per control and draw once per frame
  const pendingIn = new Map(); let inFrame = 0;
  function applyIncomingSoon(key, value, data) {
    pendingIn.set(key, [value, data]);
    if (!inFrame) inFrame = requestAnimationFrame(() => {
      inFrame = 0;
      const all = [...pendingIn]; pendingIn.clear();
      all.forEach(([k, [v, d]]) => applyIncoming(k, v, d));
    });
  }
  ['pointerdown', 'pointermove', 'wheel'].forEach(ev => document.addEventListener(ev, e => {
    const w = e.target && e.target.closest && e.target.closest('.knob-wrap, .fb-fader');
    if (w && (ev !== 'pointermove' || e.buttons)) w._touched = performance.now();
  }, { capture: true, passive: true }));
  const sxKey = a => 'sx:' + a.map(b => b.toString(16).padStart(2, '0')).join('');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  function sendDefRaw(def, v) { SEQTRAK.messagesFor(def, v).forEach(m => MIDIManager.send(m)); }
  // every knob/fader move goes through here: send it, and remember it for that track's sound
  function sendDef(def, v) { sendDefRaw(def, v); recordEdit(def, v); }

  // ---- REMEMBERED EDITS: what you changed on a sound stays with that sound (per track) until RESET ----
  const EDITS_KEY = 'fbSoundEdits';
  let soundEdits = {};
  try { soundEdits = JSON.parse(localStorage.getItem(EDITS_KEY) || '{}') || {}; } catch (e) { soundEdits = {}; }
  const curSound = new Array(11).fill(null);       // 01 1p 33: catalogue number - 1, per part
  let editsHold = false;                           // true while the app is scanning sounds (don't re-apply edits)
  let editsTimer = null;
  const saveEdits = () => { clearTimeout(editsTimer); editsTimer = setTimeout(() => { try { localStorage.setItem(EDITS_KEY, JSON.stringify(soundEdits)); } catch (e) {} }, 400); };
  const editSlot = p => (curSound[p] == null ? null : p + ':' + curSound[p]);
  function partOfDef(def) {                        // which track's SOUND a parameter belongs to (null = not a sound parameter)
    if (def.kind === 'cc') return def.rd ? def.ch : null;
    const h = def.addr[0], m = def.addr[1];
    if (h === 0x31) return m & 0x0F;
    if (h === 0x48 || h === 0x49) return 9;
    if (h === 0x41 || h === 0x42) return m & 0x0F;          // element parameters: mid = element << 4 | part
    return null;
  }
  function recordEdit(def, v) {
    const p = partOfDef(def); if (p == null) return;
    const slot = editSlot(p); if (!slot) return;
    const hex = m => Array.from(m).map(b => b.toString(16).padStart(2, '0')).join('');
    if (def.fan || def.enc) (soundEdits[slot] = soundEdits[slot] || {})['raw:' + SEQTRAK.keyOf(def)] = SEQTRAK.messagesFor(def, v).map(hex);
    else (soundEdits[slot] = soundEdits[slot] || {})[SEQTRAK.keyOf(def)] = v;
    saveEdits(); paintEdited(p);
  }
  function sendKey(key, v) {
    if (key.startsWith('raw:')) v.forEach(h => MIDIManager.send(Uint8Array.from(h.match(/../g).map(x => parseInt(x, 16)))));
    else if (key.startsWith('sx:')) MIDIManager.send(SEQTRAK.buildParam([0, 1, 2].map(i => parseInt(key.slice(3 + 2 * i, 5 + 2 * i), 16)), v));
    else { const k = key.split(':'); MIDIManager.send(SEQTRAK.buildCC(+k[1], +k[2], v)); }
  }
  const hasEdits = p => { const e = soundEdits[editSlot(p)]; return !!e && Object.keys(e).length > 0; };
  function paintEdited(p) { document.querySelectorAll(`.reset-btn[data-track="${p}"]`).forEach(b => b.classList.toggle('edited', hasEdits(p))); }
  function resetButton(p, label) {
    const b = document.createElement('button');
    b.className = 'reset-btn' + (hasEdits(p) ? ' edited' : ''); b.dataset.track = p;
    b.textContent = label || 'RESET'; b.title = 'Put this sound back to how the preset comes';
    b.onclick = () => resetSound(p);
    return b;
  }

  // knob bound to a parameter definition
  function pk(def, color, extra) {
    const k = Knob.create(Object.assign({}, def, { color: color || def.color, onChange: v => sendDef(def, v) }, extra || {}));
    return reg(def, k);
  }
  function krow(defs, color, extra) {
    const row = document.createElement('div');
    row.className = 'knob-row';
    defs.forEach(d => row.appendChild(pk(d, color, extra)));
    return row;
  }

  // ---- Parameter Requests, paced so the unit isn't flooded ----
  const reqQueue = [];
  let reqTimer = null;
  function requestDefs(defs) {
    defs.forEach(d => { if (d && d.kind === 'sx') reqQueue.push(d.addr); else if (d && d.rd) reqQueue.push(d.rd); });
    if (!reqTimer) reqTimer = setInterval(() => {
      if (!MIDIManager.isConnected()) return;
      const batch = reqQueue.splice(0, 6);
      batch.forEach(a => MIDIManager.send(SEQTRAK.buildRequest(a)));
      if (!reqQueue.length) { clearInterval(reqTimer); reqTimer = null; }
    }, 35);
  }
  function defsIn(container) {
    const out = [];
    container.querySelectorAll('.knob-wrap, .fb-fader').forEach(w => { if (w.opts && (w.opts.kind === 'sx' || w.opts.rd)) out.push(w.opts); });
    return out;
  }

  // ---- Hardware-style vertical fader ----
  function Fader(def, color, onChange) {
    const min = def.min ?? 0, max = def.max ?? 127;
    let value = def.def ?? 100;
    const w = document.createElement('div');
    w.className = 'fb-fader';
    w.style.setProperty('--kc', color);
    w.innerHTML = '<div class="fb-fader-scale"></div><div class="fb-fader-groove"><div class="fb-fader-fill"></div></div><div class="fb-fader-cap"><span></span></div>';
    const fill = w.querySelector('.fb-fader-fill'), cap = w.querySelector('.fb-fader-cap');
    const draw = () => {
      const f = (value - min) / (max - min);
      fill.style.height = (f * 100) + '%';
      cap.style.bottom = `calc(${f * 100}% - ${f * 30}px)`;
      if (w.onDraw) w.onDraw(value);
    };
    const set = (v, user) => {
      v = Math.round(Math.min(max, Math.max(min, v)));
      if (v === value) return;
      value = v; draw();
      if (user && onChange) onChange(value);
    };
    let drag = null;
    w.addEventListener('pointerdown', e => {
      const r = w.getBoundingClientRect();
      const onCap = e.target.closest('.fb-fader-cap');
      if (!onCap) set(min + (1 - (e.clientY - r.top - 15) / (r.height - 30)) * (max - min), true);
      drag = { y: e.clientY, v: value, h: r.height - 30 };
      w.setPointerCapture(e.pointerId); w.classList.add('active'); e.preventDefault();
    });
    w.addEventListener('pointermove', e => {
      if (!drag) return;
      const scale = e.shiftKey ? 0.25 : 1;
      set(drag.v + (drag.y - e.clientY) / drag.h * (max - min) * scale, true);
    });
    const end = () => { drag = null; w.classList.remove('active'); };
    w.addEventListener('pointerup', end); w.addEventListener('pointercancel', end);
    w.addEventListener('dblclick', () => set(def.def ?? 100, true));
    w.addEventListener('wheel', e => { e.preventDefault(); set(value + (e.deltaY < 0 ? 2 : -2), true); }, { passive: false });
    w.setValue = v => { set(v, false); w.classList.remove('synced'); void w.offsetWidth; w.classList.add('synced'); };
    w.getValue = () => value;
    w.opts = def;
    requestAnimationFrame(draw);
    draw();
    return w;
  }

  // ======================================================
  // MIX PAGE — strips on the left, selected track's sound on the right
  // ======================================================
  const stripsEl = document.getElementById('mix-strips');
  const sndHead = document.getElementById('snd-head');
  const sndGrid = document.getElementById('snd-grid');
  let selTrack = 7;
  let soloTrack = -1;

  const volFaders = [], panKnobs = [];               // v9aw: kept so a drag on a clip can move them
  SEQTRAK.TRACKS.forEach((tk, p) => {
    const s = document.createElement('div');
    s.className = 'strip' + (p === selTrack ? ' sel' : '');
    s.dataset.track = p;
    s.style.setProperty('--kc', tk.color);
    s.innerHTML = `<button class="strip-name">${trackShort(p)}</button><div class="strip-snd" title=""></div>`;
    const pan = pk(SEQTRAK.P.pan(p), tk.color, { size: 'sm', label: 'PAN' });
    panKnobs[p] = pan;
    pan.classList.add('strip-pan');                    // v9p: small pan knob with its value beside it -> taller fader
    const panRow = document.createElement('div'); panRow.className = 'strip-panrow';
    panRow.appendChild(pan); s.appendChild(panRow);
    const volDef = SEQTRAK.P.volume(p);
    const fader = reg(volDef, Fader(volDef, tk.color, v => sendDef(volDef, v)));
    volFaders[p] = fader;
    const readout = document.createElement('div');
    readout.className = 'strip-val';
    fader.onDraw = v => { readout.textContent = v; };
    s.appendChild(fader);
    s.appendChild(readout);
    const btns = document.createElement('div');
    btns.className = 'strip-btns';
    const mute = document.createElement('button'); mute.className = 'strip-m'; mute.textContent = 'M';
    const solo = document.createElement('button'); solo.className = 'strip-s'; solo.textContent = 'S';
    mute.addEventListener('click', e => { e.stopPropagation(); setMute(p, !muted[p]); });   // v9aw: one mute path, so the clip grid greys too
    solo.addEventListener('click', e => {
      e.stopPropagation();
      soloTrack = soloTrack === p ? -1 : p;
      stripsEl.querySelectorAll('.strip-s').forEach((b, i) => b.classList.toggle('on', i === soloTrack));
      MIDIManager.sendCC(p, 24, soloTrack < 0 ? 0 : soloTrack + 1);       // CC24: 0 off / 1-11 track
    });
    btns.append(mute, solo);
    s.appendChild(btns);
    s.querySelector('.strip-name').addEventListener('click', () => selectTrack(p));
    {                                                         // v9p: every strip shows its type; drum tracks 1-7 can change it
      const tb = document.createElement(p < 7 ? 'button' : 'div'); tb.className = 'strip-type' + (p < 7 ? ' can' : '');
      tb.dataset.track = p; tb.textContent = stripTypeText(p);
      if (p < 7) { tb.title = 'Change this track: drum, drum kit or synth'; tb.onclick = e => { e.stopPropagation(); openTypeMenu(tb, p); }; }
      s.insertBefore(tb, panRow);
    }
    stripsEl.appendChild(s);
  });

  // master strip: the SEQTRAK has two masters - speaker (00 00 00) and headphones/line out (00 00 01).
  // The fader drives whichever one is in use: the unit reports when a lead is plugged in (01 10 07).
  const masterStrip = document.createElement('div');
  let hpPlugged = false;
  function setPlug(v) {
    hpPlugged = !!v;
    masterStrip.classList.toggle('phones', hpPlugged);
    masterStrip.querySelector('.main-out').textContent = hpPlugged ? 'PHONES' : 'SPEAKER';
  }
  {
    const s = masterStrip;
    s.className = 'strip strip-master';
    s.style.setProperty('--kc', '#ffffff');
    s.innerHTML = `<div class="strip-name">MAIN</div><button class="strip-snd main-out" title="Tap to switch between the speaker and the headphone/line output">SPEAKER</button><div class="strip-spacer"></div>`;
    [[SEQTRAK.MASTER_VOLUME, 'spk'], [SEQTRAK.HP_VOLUME, 'hp']].forEach(([def, id]) => {
      const box = document.createElement('div'); box.className = 'main-fader main-' + id;
      const f = reg(def, Fader(def, '#cfe3ff', v => sendDef(def, v)));
      const ro = document.createElement('div'); ro.className = 'strip-val';
      f.onDraw = v => { ro.textContent = v; };
      box.append(f, ro); s.appendChild(box);
    });
    s.querySelector('.main-out').onclick = () => setPlug(!hpPlugged);
    const sp = document.createElement('div'); sp.className = 'strip-btns'; s.appendChild(sp);
    stripsEl.appendChild(s);
  }

  function section(title, color, body, cls) {
    const p = document.createElement('div');
    p.className = 'snd-sec' + (cls ? ' ' + cls : '');
    p.style.setProperty('--kc', color);
    p.innerHTML = `<div class="snd-sec-title"><span class="dot"></span>${title}</div>`;
    p.appendChild(body);
    return p;
  }

  // ONE selected track for the whole app (mix, sequencer, FX, M-One) and for the unit itself
  const trackSelHooks = [];
  function selectTrack(p, fromUnit) {
    if (!(p >= 0 && p <= 10)) return;
    const changed = p !== selTrack;
    selTrack = p;
    stripsEl.querySelectorAll('.strip').forEach(s => s.classList.toggle('sel', +s.dataset.track === p));
    buildSound(p);
    if (!fromUnit && MIDIManager.isConnected()) MIDIManager.send(SEQTRAK.buildParam(SEQTRAK.CURRENT_PART, p));
    trackSelHooks.forEach(fn => { try { fn(p, changed); } catch (e) { console.warn(e); } });
  }
  document.querySelector('.tab[data-page="dx"]').addEventListener('click', () => { if (selTrack !== 9) selectTrack(9); });
  document.querySelector('.tab[data-page="m1"]').addEventListener('click', async () => {
    if (typeof m1Target === 'number' && selTrack !== m1Target) selectTrack(m1Target);
    if (MIDIManager.isConnected()) { await fetchName(m1Target); try { syncM1Pick(m1Target); } catch (e) {} }   // v9s: light the sound it holds now
  });

  function buildSound(p) {
    unreg(sndGrid);
    sndGrid.innerHTML = '';
    const tk = SEQTRAK.TRACKS[p], c = tk.color, P = SEQTRAK.P;
    const grp = groupOf(p);
    const groupName = { drum: trackType[p] === 3 ? 'DRUM KIT' : 'DRUM', synth: libOf(p) === 'm1' ? 'M1 SYNTH' : 'AWM2 SYNTH', dx: 'DX · FM', sampler: 'SAMPLER' }[grp];
    sndHead.style.setProperty('--kc', c);
    sndHead.innerHTML = `<div class="snd-head-name">${trackTitle(p)}</div><div class="snd-head-info"><div class="snd-head-sound" id="snd-head-sound">${soundNames[p] || '—'}</div><div class="snd-head-sub">TRACK ${p + 1} · CH ${p + 1} · ${groupName}</div></div>`;
    if (presetEngine(p)) {
      const nav = document.createElement('div');
      nav.className = 'snd-head-nav';
      nav.innerHTML = '<button class="snd-nav-btn" data-d="-1">◀</button><button class="snd-nav-btn snd-browse-btn">BROWSE</button><button class="snd-nav-btn" data-d="1">▶</button>';
      const m1 = grp === 'synth' && libOf(p) === 'm1';
      nav.querySelectorAll('[data-d]').forEach(b => b.onclick = () => m1 ? stepM1(p, +b.dataset.d) : stepPreset(p, +b.dataset.d));
      nav.querySelector('.snd-browse-btn').onclick = () => { if (m1) { setM1Target(p); document.querySelector('.tab[data-page="m1"]').click(); } else openBrowser(p); };
      if (grp === 'synth') {                                              // v9p: AWM2 | M1 switch
        const lib = document.createElement('div'); lib.className = 'snd-lib';
        lib.innerHTML = `<button data-l="awm2"${m1 ? '' : ' class="on"'}>AWM2</button><button data-l="m1"${m1 ? ' class="on"' : ''}>M1</button>`;
        lib.querySelectorAll('button').forEach(b => b.onclick = () => { if (b.dataset.l !== libOf(p)) setLib(p, b.dataset.l, true); });
        sndHead.appendChild(lib);
      }
      sndHead.appendChild(nav);
    }
    if (grp === 'dx') {
      const go = document.createElement('button');
      go.className = 'snd-head-go'; go.textContent = 'DX EDITOR ▸';
      go.onclick = () => document.querySelector('.tab[data-page="dx"]').click();
      sndHead.appendChild(go);
    }
    sndHead.appendChild(resetButton(p));
    const add = (t, defs, cls) => sndGrid.appendChild(section(t, c, krow(defs, c), cls));

    if (grp === 'drum') {
      add('PITCH', [P.drumPitch(p), P.velDepth(p)]);
      add('FILTER', [P.cutoff(p), P.reso(p), P.fegDepth(p)]);
      add('AMP', [P.ampAttack(p), P.ampDecRel(p), P.aegS(p)]);
      add('EQ', [P.eqLow(p), P.eqHigh(p)]);
      add('SENDS', [P.reverb(p), P.delay(p)]);
    } else if (grp === 'synth') {
      add('FILTER', [P.cutoff(p), P.reso(p), P.fegDepth(p)]);
      add('AMP', [P.ampAttack(p), P.ampDecRel(p), P.aegS(p), P.aegR(p)]);
      add('FILTER ENVELOPE', [P.fegA(p), P.fegD(p), P.fegS(p), P.fegR(p)], 'wide');
      add('PLAY', [P.monoPoly(p), P.portaTime(p), P.noteShift(p)]);
      add('ARP', [P.arpType(p), P.arpGate(p)]);
      add('EQ', [P.eqLow(p), P.eqHigh(p)]);
      add('SENDS', [P.reverb(p), P.delay(p)]);
    } else if (grp === 'dx') {
      add('FM', [P.fmAlgoCC(p), P.fmModCC(p), P.fmFreqCC(p), P.fmFbCC(p)], 'wide');
      add('CARRIER', [P.fmAttack(p), P.fmDecay(p), P.fmRelease(p)]);
      add('PLAY', [P.monoPoly(p), P.noteShift(p)]);
      add('ARP', [P.arpType(p), P.arpGate(p)]);
      add('EQ', [P.eqLow(p), P.eqHigh(p)]);
      add('SENDS', [P.reverb(p), P.delay(p)]);
    } else {
      add('FILTER', [P.cutoff(p), P.reso(p)]);
      add('AMP', [P.ampAttack(p), P.ampDecRel(p), P.aegS(p), P.aegR(p)]);
      add('PLAY', [P.noteShift(p), P.velDepth(p)]);
      add('EQ', [P.eqLow(p), P.eqHigh(p)]);
      add('SENDS', [P.reverb(p), P.delay(p)]);
    }
    requestDefs(defsIn(sndGrid));
  }
  // ---- Factory preset browser (2,424 presets; Drum/Synth/DX here) ----
  const presetEngine = p => ({ drum: 'Drum', synth: 'Synth', dx: 'DX' })[groupOf(p)] || null;
  const curPreset = new Array(11).fill(0);          // last preset number loaded from the app, per part
  const browserEl = document.getElementById('preset-browser');
  let brPart = 7, brCat = -1, brQuery = '';
  function loadPreset(p, n) {
    const E = PRESETS[presetEngine(p)];
    const k = n - E.first;
    if (k < 0 || k >= E.list.length) return;
    curPreset[p] = n;
    { const ms = SEQTRAK.loadSound(p, 63, (n - 1) >> 7, (n - 1) & 127); const a = new Uint8Array(ms.reduce((s,m)=>s+m.length,0)); let o=0; ms.forEach(m=>{a.set(m,o);o+=m.length;}); MIDIManager.send(a); }
    setSoundName(p, E.list[k][0]);
    onSoundChanged(p);            // reads back the number + name, puts your saved edits back, then the knobs follow
  }
  function stepPreset(p, d) {
    const E = PRESETS[presetEngine(p)];
    let n = curSound[p] != null && curSound[p] + 1 >= E.first && curSound[p] + 1 < E.first + E.list.length ? curSound[p] + 1 : curPreset[p];
    if (!n) { const k = E.list.findIndex(x => x[0].toLowerCase() === (soundNames[p] || '').toLowerCase()); n = k >= 0 ? E.first + k : E.first - d; }
    n += d;
    if (n < E.first) n = E.first + E.list.length - 1;
    if (n >= E.first + E.list.length) n = E.first;
    loadPreset(p, n);
  }
  function openBrowser(p) {
    brPart = p; brCat = -1; brQuery = '';
    browserEl.classList.remove('hidden');
    renderBrowser();
    const q = browserEl.querySelector('.br-search'); q.value = ''; 
  }
  function renderBrowser() {
    const eng = presetEngine(brPart), E = PRESETS[eng], tk = SEQTRAK.TRACKS[brPart];
    browserEl.style.setProperty('--kc', tk.color);
    browserEl.querySelector('.br-title').textContent = `${trackTitle(brPart)} · ${eng.toUpperCase()} PRESETS`;
    const cats = browserEl.querySelector('.br-cats');
    cats.innerHTML = '';
    ['ALL', ...E.cats].forEach((c, i) => {
      const b = document.createElement('button');
      b.className = 'br-cat' + ((i - 1) === brCat ? ' on' : '');
      const n = i === 0 ? E.list.length : E.list.filter(x => x[1] === i - 1).length;
      b.innerHTML = `${c.toUpperCase()}<span>${n}</span>`;
      b.onclick = () => { brCat = i - 1; renderBrowser(); };
      cats.appendChild(b);
    });
    const list = browserEl.querySelector('.br-list');
    list.innerHTML = '';
    const q = brQuery.toLowerCase();
    let shown = 0;
    E.list.forEach((x, k) => {
      if (brCat >= 0 && x[1] !== brCat) return;
      if (q && !x[0].toLowerCase().includes(q)) return;
      if (shown++ > 600) return;
      const n = E.first + k;
      const b = document.createElement('button');
      b.className = 'br-item' + (n === curPreset[brPart] ? ' on' : '');
      b.innerHTML = `<span class="br-num">${n}</span><span class="br-name">${x[0]}</span><span class="br-c">${E.cats[x[1]]}</span>`;
      b.onclick = () => { loadPreset(brPart, n); list.querySelectorAll('.br-item').forEach(e => e.classList.remove('on')); b.classList.add('on'); };
      list.appendChild(b);
    });
    browserEl.querySelector('.br-count').textContent = shown > 601 ? `${shown} sounds (first 600 shown - search to narrow)` : `${shown} sounds`;
  }
  browserEl.querySelector('.br-search').addEventListener('input', e => { brQuery = e.target.value; renderBrowser(); });
  browserEl.querySelector('.br-close').onclick = () => browserEl.classList.add('hidden');

  buildSound(selTrack);

  // ======================================================
  // DX PAGE — two operators on the left (1·2 / 3·4), common on the right
  // ======================================================
  const DX = SEQTRAK.DX_COMMON, OP = SEQTRAK.DX_OP;
  const dxOps = document.getElementById('dx-ops');
  const dxRight = document.getElementById('dx-right');
  const OPC = ['#40c8e0', '#2d8cf0', '#9060e0', '#e060c0'];

  // envelope picture: DX EG goes L4 -> L1 (R1) -> L2 (R2) -> L3 (R3) ... key off -> L4 (R4)
  function egGraph(color, bipolar) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 200 60');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.classList.add('eg-graph');
    svg.innerHTML = `<path class="eg-fill" fill="${color}" fill-opacity=".12"/><path class="eg-line" stroke="${color}" fill="none" stroke-width="1.6"/>` +
      (bipolar ? '<line x1="0" y1="30" x2="200" y2="30" stroke="#ffffff22" stroke-dasharray="3 3"/>' : '');
    svg.update = (R, L, lmin, lmax) => {
      const y = l => 56 - (l - lmin) / (lmax - lmin) * 52;
      const t = r => 6 + (127 - r) / 127 * 40;
      let x = 2;
      const pts = [[x, y(L[3])]];
      for (let i = 0; i < 3; i++) { x += t(R[i]); pts.push([x, y(L[i])]); }
      x += 30; pts.push([x, y(L[2])]);
      x += t(R[3]); pts.push([Math.min(x, 198), y(L[3])]);
      const d = 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
      svg.querySelector('.eg-line').setAttribute('d', d);
      svg.querySelector('.eg-fill').setAttribute('d', d + `L${pts[pts.length - 1][0].toFixed(1)} 58L2 58Z`);
    };
    return svg;
  }
  function egBlock(rDefs, lDefs, color, bipolar, lmin, lmax) {
    const box = document.createElement('div');
    box.className = 'eg-block';
    const g = egGraph(color, bipolar);
    box.appendChild(g);
    const knobs = [];
    const redraw = () => g.update(knobs.slice(0, 4).map(k => k.getValue()), knobs.slice(4).map(k => k.getValue()), lmin, lmax);
    const row = document.createElement('div');
    row.className = 'knob-row eg-row';
    [...rDefs, ...lDefs].forEach(d => {
      const k = Knob.create(Object.assign({}, d, { size: 'sm', color, onChange: v => { sendDef(d, v); redraw(); } }));
      const sv = k.setValue; k.setValue = v => { sv(v); redraw(); };
      reg(d, k); knobs.push(k); row.appendChild(k);
    });
    box.appendChild(row);
    redraw();
    return box;
  }

  function opColumn(o) {
    const c = OPC[o];
    const col = document.createElement('div');
    col.className = 'dx-op';
    col.dataset.op = o;
    col.style.setProperty('--kc', c);

    const head = document.createElement('div');
    head.className = 'dx-op-head';
    head.innerHTML = `<span class="dx-op-num">OP ${o + 1}</span>`;
    const onDef = OP.onOff(o);
    const onT = Knob.toggle('ON', true, v => sendDef(onDef, v ? 1 : 0));
    onT.setValue = v => onT.setOn(v); onT.opts = onDef; onT.classList.add('knob-wrap'); reg(onDef, onT);
    const modeDef = OP.freqMode(o);
    const mode = Knob.segment(['RATIO', 'FIXED'], 0, i => sendDef(modeDef, i));
    mode.setValue = v => mode.setIndex(v); mode.opts = modeDef; mode.classList.add('knob-wrap'); reg(modeDef, mode);
    head.append(onT, mode);
    col.appendChild(head);

    const main = document.createElement('div');
    main.className = 'dx-op-main';
    main.appendChild(pk(OP.level(o), c, { size: 'lg' }));
    const freq = krow([OP.coarse(o), OP.fine(o), OP.detune(o)], c);
    main.appendChild(freq);
    col.appendChild(main);

    col.appendChild(section('ENVELOPE', c, egBlock(
      [OP.egR1(o), OP.egR2(o), OP.egR3(o), OP.egR4(o)],
      [OP.egL1(o), OP.egL2(o), OP.egL3(o), OP.egL4(o)], c, false, 0, 127)));
    col.appendChild(section('TONE', c, krow([OP.fbLevel(o), OP.fbType(o), OP.velSens(o), OP.amd(o)], c, { size: 'sm' })));
    col.appendChild(section('KEY SCALING', c, krow([OP.rateScl(o), OP.lvlSclL(o), OP.crvL(o), OP.lvlSclR(o), OP.crvR(o)], c, { size: 'sm' })));

    const tg = document.createElement('div');
    tg.className = 'dx-op-foot';
    const pmdDef = OP.pmdOn(o), pegDef = OP.pegOn(o);
    const pmdT = Knob.toggle('PITCH MOD', true, v => sendDef(pmdDef, v ? 1 : 0));
    const pegT = Knob.toggle('PITCH EG', true, v => sendDef(pegDef, v ? 1 : 0));
    [[pmdT, pmdDef], [pegT, pegDef]].forEach(([t, d]) => { t.setValue = v => t.setOn(v); t.opts = d; t.classList.add('knob-wrap'); reg(d, t); });
    tg.append(pmdT, pegT);
    col.appendChild(tg);
    return col;
  }

  for (let o = 0; o < 4; o++) dxOps.appendChild(opColumn(o));
  let opPair = 0;
  function showPair(i) {
    opPair = i;
    dxOps.querySelectorAll('.dx-op').forEach(c => c.classList.toggle('hidden', Math.floor(+c.dataset.op / 2) !== i));
  }
  document.getElementById('dx-op-switch').appendChild(Knob.segment(['OP 1 · 2', 'OP 3 · 4'], 0, showPair));
  document.getElementById('dx-op-switch').appendChild(resetButton(9, 'RESET DX'));
  showPair(0);

  // right side: algorithm, LFO, pitch EG, FM quick
  {
    const algoBox = document.createElement('div');
    algoBox.className = 'algo-grid';
    const algoDef = DX.algorithm;
    const big = document.createElement('div');
    big.className = 'algo-big';
    const btns = [];
    for (let a = 0; a < 12; a++) {
      const b = document.createElement('button');
      b.className = 'algo-btn'; b.textContent = a + 1;
      b.onclick = () => { setAlgo(a); sendDef(algoDef, a); };
      btns.push(b); algoBox.appendChild(b);
    }
    function setAlgo(a) { btns.forEach((b, i) => b.classList.toggle('active', i === a)); big.textContent = a + 1; }
    setAlgo(0);
    const algoW = document.createElement('div');
    algoW.className = 'algo-wrap knob-wrap';
    algoW.append(big, algoBox);
    algoW.setValue = setAlgo; algoW.opts = algoDef; reg(algoDef, algoW);
    dxRight.appendChild(section('ALGORITHM', '#9060e0', algoW, 'dx-sec'));

    const lfo = document.createElement('div');
    lfo.className = 'dx-lfo';
    const waveDef = DX.lfoWave;
    const wave = Knob.segment(SEQTRAK.LFO_WAVES, 0, i => sendDef(waveDef, i));
    wave.classList.add('knob-wrap', 'wave-seg'); wave.setValue = v => wave.setIndex(v); wave.opts = waveDef; reg(waveDef, wave);
    lfo.appendChild(wave);
    lfo.appendChild(krow([DX.lfoSpeed, DX.lfoDelay, DX.lfoPmd, DX.pbSens], '#40c8e0'));
    dxRight.appendChild(section('LFO · PITCH', '#40c8e0', lfo, 'dx-sec'));

    dxRight.appendChild(section('PITCH ENVELOPE', '#e0c040', egBlock(
      [DX.pegR1, DX.pegR2, DX.pegR3, DX.pegR4], [DX.pegL1, DX.pegL2, DX.pegL3, DX.pegL4], '#e0c040', true, 0x10, 0x70), 'dx-sec'));

    const P = SEQTRAK.P;
    const dxArt = document.createElement('div'); dxArt.className = 'dx-art';
    setTimeout(() => dxRight.appendChild(dxArt), 0);
    dxRight.appendChild(section('FM MACRO · TRACK 10', '#9040d0',
      krow([P.fmModCC(9), P.fmFreqCC(9), P.fmFbCC(9), P.fmAttack(9), P.fmDecay(9), P.fmRelease(9)], '#9040d0', { size: 'sm' }), 'dx-sec'));
  }

  // read the DX sound when the DX tab is opened
  document.querySelector('.tab[data-page="dx"]').addEventListener('click', () => requestDefs(defsIn(document.getElementById('page-dx'))));

  // ======================================================
  // REQUEST / REPLY + SOUND NAMES
  // ======================================================
  const waiters = new Map();          // sx key -> [resolve]
  function ask(addr, ms) {
    const key = 'sx:' + addr.map(b => b.toString(16).padStart(2, '0')).join('');
    return new Promise(res => {
      const list = waiters.get(key) || [];
      const done = d => { clearTimeout(t); res(d); };
      const t = setTimeout(() => { const l = waiters.get(key) || []; const i = l.indexOf(done); if (i >= 0) l.splice(i, 1); res(null); }, ms || 700);
      list.push(done); waiters.set(key, list);
      MIDIManager.send(SEQTRAK.buildRequest(addr));
    });
  }
  function waitKey(key, ms) {           // v9r: wait for a message the unit sends by itself (no request)
    return new Promise(res => {
      const list = waiters.get(key) || [];
      const done = d => { clearTimeout(t); res(d); };
      const t = setTimeout(() => { const l = waiters.get(key) || []; const i = l.indexOf(done); if (i >= 0) l.splice(i, 1); res(null); }, ms);
      list.push(done); waiters.set(key, list);
    });
  }
  async function askRetry(addr, ms, tries) {
    for (let i = 0; i < (tries || 2); i++) { const d = await ask(addr, ms); if (d) return d; }
    return null;
  }
  async function fetchName(p) {
    const d = await askRetry(SEQTRAK.soundNameAddr(p), 700, 2);
    if (!d) return null;
    return setSoundName(p, SEQTRAK.decodeName(d));
  }
  function setSoundName(p, name) {
    soundNames[p] = name;
    document.querySelectorAll(`.track-chip[data-track="${p}"]`).forEach(c => { c.title = name; const sm = c.querySelector('small'); if (sm) sm.textContent = name; });
    const ln = document.querySelector(`.lg-track[data-track="${p}"] small`); if (ln) ln.textContent = name || '—';
    const hd = document.querySelectorAll('#launch-grid .cg-head > div')[p]; if (hd) { const sm = hd.querySelector('small'); if (sm) sm.textContent = name || ''; hd.title = name || ''; }
    if (typeof seqBody !== 'undefined') { const pr = seqBody.querySelector('.pad-row'); if (pr && pr.querySelector('.pad.drum')) pr.replaceWith(padRow()); const mn = seqBody.querySelector(`.mt-row[data-track="${p}"] .mt-name small`); if (mn) mn.textContent = name; }
    const s = stripsEl.querySelector(`.strip[data-track="${p}"] .strip-snd`);
    if (s) { s.textContent = name; s.title = name; }
    if (p === selTrack) showSoundName();
    if (p === m1Target && typeof m1LoadedName !== 'undefined' && name) m1LoadedName.textContent = name;
    try { syncM1Pick(p); } catch (e) {}                      // v9q: a sound picked on the unit shows on the M-ONE grid too
    return name;
  }
  function showSoundName() {
    const el = document.getElementById('snd-head-sound');
    if (el) el.textContent = soundNames[selTrack] || '—';
  }
  // the unit changed sound on part p: read the new name and the new sound's knobs
  let pcTimers = {};
  // v9q: the SEQTRAK doesn't always tell us when its sound knob picks a new sound (drums and synths over Bluetooth),
  // so every 1.2 s ask the selected track's sound number - one tiny message - and follow it when it moved.
  let soundPollBusy = false;   // v9r: also follows the track picked on the unit
  if (false) setInterval(async () => {   // v9u: OFF - asking every second clogged the Bluetooth link
    if (soundPollBusy || editsHold || document.hidden || !MIDIManager.isConnected() || typeof scanning !== 'undefined' && scanning) return;
    soundPollBusy = true;
    try {
      const cp = await askRetry(SEQTRAK.CURRENT_PART, 400, 1);      // v9r: follow the track picked on the unit
      if (cp && cp.length && cp[0] <= 10 && cp[0] !== selTrack) selectTrack(cp[0], true);
      const p = selTrack, was = curSound[p];
      const d = await askRetry(SEQTRAK.CURRENT_SOUND(p), 400, 1);
      if (d && d.length >= 2) { const n = (d[0] << 7) | d[1]; if (was != null && n !== was) soundLoaded(p); else if (was == null) curSound[p] = n; }
    } catch (e) {}
    soundPollBusy = false;
  }, 900);
  function onSoundChanged(p) {
    clearTimeout(pcTimers[p]);
    pcTimers[p] = setTimeout(() => soundLoaded(p), 220);
  }
  async function readSoundNo(p) {
    const d = await askRetry(SEQTRAK.CURRENT_SOUND(p), 500, 2);
    if (d && d.length >= 2) curSound[p] = (d[0] << 7) | d[1];
    return curSound[p];
  }
  function refreshKnobs(p) {                       // the knobs follow what the unit now holds
    if (p === selTrack) requestDefs(defsIn(sndGrid));
    if (p === 9) requestDefs(defsIn(document.getElementById('page-dx')));
    if (p === m1Target) requestDefs(defsIn(m1QE).concat(defsIn(m1SN)));
    paintEdited(p);
  }
  async function soundLoaded(p) {
    if (editsHold) return;
    await readSoundNo(p);
    await fetchName(p);
    const e = soundEdits[editSlot(p)];
    if (e) { Object.entries(e).forEach(([k, v]) => sendKey(k, v)); await sleep(150); }   // your edits for this sound come back
    refreshKnobs(p);
  }
  // Load by sound number n = what 01 1p 33 reads for that sound, and check what landed.
  // Factory sounds (n < 4096, catalogue number - 1): bank LSB = n >> 7, program = n & 127.
  // User sounds (n = their content number, 4096 up) sit in the user banks (LSB 32+) in number order:
  // slot = n - 4096 on this unit (measured 25 Nov); if sounds get deleted the offset is found by reading back.
  const USERBASE_KEY = 'fbUserBase2';
  let userBase = parseInt(localStorage.getItem(USERBASE_KEY), 10) || 4096;
  async function loadContent(p, c) {
    let base = userBase;
    for (let t = 0; t < 4; t++) {
      const slot = c - base;
      const tri = c < 4096 ? [c >> 7, c & 127] : (slot >= 0 ? [32 + (slot >> 7), slot & 127] : null);
      if (!tri) { base = c; continue; }
      { const ms = SEQTRAK.loadSound(p, 63, tri[0], tri[1]); const a = new Uint8Array(ms.reduce((s,m)=>s+m.length,0)); let o=0; ms.forEach(m=>{a.set(m,o);o+=m.length;}); MIDIManager.send(a); }
      await sleep(280);
      const d = await askRetry(SEQTRAK.CURRENT_SOUND(p), 600, 3);
      if (!d || d.length < 2) continue;
      const got = (d[0] << 7) | d[1];
      curSound[p] = got;
      if (got === c) { if (base !== userBase) { userBase = base; try { localStorage.setItem(USERBASE_KEY, String(base)); } catch (e) {} } return true; }
      if (c < 4096 || got < 4096) return false;
      base += got - c;                              // slot was off by (got - c): correct and try again
    }
    return false;
  }
  // RESET: forget the saved edits for this track's sound and load the sound fresh (a reload clears every
  // offset on the unit - checked on hardware), then the knobs read the preset's own values back.
  async function resetSound(p) {
    if (!MIDIManager.isConnected()) return;
    if (curSound[p] == null) await readSoundNo(p);
    const slot = editSlot(p);
    if (slot && soundEdits[slot]) { delete soundEdits[slot]; saveEdits(); }
    editsHold = true;
    try { if (curSound[p] != null) await loadContent(p, curSound[p]); } finally { editsHold = false; }
    await sleep(120);
    fetchName(p);
    refreshKnobs(p);
  }

  // ======================================================
  // FX PAGE — send reverb, send delay, master effects, track effect
  // ======================================================
  const fxGrid = document.getElementById('fx-grid');
  const FXD = SEQTRAK.FX;
  const typeLabels = new Map();       // sx key of a TYPE address -> Set of elements
  function addTypeLabel(def, el) {
    const k = SEQTRAK.keyOf(def);
    if (!typeLabels.has(k)) typeLabels.set(k, new Set());
    typeLabels.get(k).add(el);
  }
  function setTypeName(key, name) { const set = typeLabels.get(key); if (set) set.forEach(el => { if (document.body.contains(el)) el.textContent = name; }); }
  function fxPanel(title, color, typeDef, onDef, knobs, note) {
    const body = document.createElement('div');
    body.className = 'fx-body';
    const top = document.createElement('div');
    top.className = 'fx-top';
    if (typeDef) {
      const t = document.createElement('div');
      t.className = 'fx-type'; t.textContent = '—';
      addTypeLabel(typeDef, t);
      top.appendChild(t);
    }
    if (onDef) {
      const tg = Knob.toggle('ON', true, v => sendDef(onDef, v ? 1 : 0));
      tg.setValue = v => tg.setOn(v); tg.opts = onDef; tg.classList.add('knob-wrap'); reg(onDef, tg);
      top.appendChild(tg);
    }
    body.appendChild(top);
    body.appendChild(krow(knobs, color));
    if (note) { const n = document.createElement('div'); n.className = 'fx-note'; n.textContent = note; body.appendChild(n); }
    return section(title, color, body, 'fx-sec');
  }
  const PARAM_NOTE = 'PARAM 1-3 are the effect\'s three FX knobs - what they do depends on the effect type.';
  fxGrid.appendChild(fxPanel('SEND REVERB', '#40c8e0', FXD.revType, FXD.revOn, [...FXD.revP, FXD.revReturn, FXD.revPan], PARAM_NOTE));
  fxGrid.appendChild(fxPanel('SEND DELAY', '#f08030', FXD.dlyType, FXD.dlyOn, [...FXD.dlyP, FXD.dlyReturn, FXD.dlyPan, FXD.dlyToRev]));
  [1, 2, 3].forEach(e => fxGrid.appendChild(fxPanel('MASTER FX ' + e, ['#9060e0', '#e060c0', '#e0c040'][e - 1], FXD.mType(e), FXD.mOn(e), FXD.mP(e))));

  // track effect + sends, for the track picked in the chips
  const fxTrackWrap = document.createElement('div');
  fxTrackWrap.className = 'fx-track';
  const fxChips = document.createElement('div');
  fxChips.className = 'track-chips';
  const fxTrackBody = document.createElement('div');
  let fxTrack = 7;
  function buildFxTrack() {
    unreg(fxTrackBody); fxTrackBody.innerHTML = '';
    const tk = SEQTRAK.TRACKS[fxTrack];
    fxTrackBody.appendChild(krow([...FXD.trackP(fxTrack), SEQTRAK.P.reverb(fxTrack), SEQTRAK.P.delay(fxTrack)], tk.color));
    fxChips.querySelectorAll('.track-chip').forEach((c, i) => {
      const on = i === fxTrack;
      c.classList.toggle('active', on); c.style.background = on ? SEQTRAK.TRACKS[i].color : ''; c.style.color = on ? '#fff' : '';
    });
  }
  SEQTRAK.TRACKS.forEach((tk, i) => {
    const c = document.createElement('button');
    c.className = 'track-chip'; c.dataset.track = i; c.textContent = trackShort(i); c.style.borderColor = tk.color;
    c.onclick = () => selectTrack(i);
    fxChips.appendChild(c);
  });
  fxTrackWrap.append(fxChips, fxTrackBody);
  fxGrid.appendChild(section('TRACK FX + SENDS', '#2d8cf0', fxTrackWrap, 'fx-sec wide'));
  buildFxTrack();
  trackSelHooks.push(p => { if (p !== fxTrack) { fxTrack = p; buildFxTrack(); if (!document.getElementById('page-fx').classList.contains('hidden')) requestDefs(defsIn(fxTrackBody)); } });
  async function readFxTypes() {
    for (const key of typeLabels.keys()) {
      const addr = [0, 1, 2].map(i => parseInt(key.slice(3 + i * 2, 5 + i * 2), 16));
      const d = await askRetry(addr, 600, 2);
      if (d && d.length >= 2) setTypeName(key, SEQTRAK.fxTypeName(d[0], d[1]));
    }
  }
  document.querySelector('.tab[data-page="fx"]').addEventListener('click', () => {
    requestDefs(defsIn(document.getElementById('page-fx')));
    readFxTypes();
  });

  // ======================================================
  // SEQ PAGE — STEP / CHORDS / PIANO ROLL on one note engine
  // DRUM-type parts: step record (70). SYNTH-type parts (incl. re-typed drums), DX, SAMPLER:
  // piano roll event lists (72-75 or 22-25). Patterns: 30 5p 0F, lengths 30 5p 16+2n.
  // ======================================================
  const seqTrackChips = document.getElementById('seq-track-chips');
  const seqMsg = document.getElementById('seq-msg');
  const seqBody = document.getElementById('seq-body');
  let seqTrack = 0, seqLen = 16, playing = false, recOn = false, seqMode = 'mono';
  const patSel = new Array(11).fill(0);
  const steps = Array.from({ length: 11 }, () => new Array(128).fill(null));   // drum parts: null unknown, false empty, {note,vel,gate}
  const rollEvents = Array.from({ length: 11 }, () => null);                  // roll parts: [{idx,time,note,vel,gate}]
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = n => NOTE_NAMES[n % 12] + (Math.floor(n / 12) - 2);          // Yamaha: 60 = C3
  const isDrumPart = p => !usesRoll(p);
  // v9l: where a step starts in a roll's event time. Drum rolls (parts 0-6) use the step CENTRE (+60, checked on hardware);
  // synth rolls (parts 7-10) use the step line itself (+0) - read off notes Chris recorded on SYNTH 1, 27 Nov.
  const rollOff = p => (p >= 7 ? 0 : 60);
  const TPS = 120;                                                               // ticks per 16th step

  // ---- chips ----
  function buildSeqChips() {
    seqTrackChips.innerHTML = '';
    SEQTRAK.TRACKS.forEach((tk, i) => {
      const chip = document.createElement('button');
      chip.className = 'track-chip seq-chip' + (i === seqTrack ? ' active' : '');
      chip.dataset.track = i; chip.style.borderColor = tk.color;
      if (i === seqTrack) { chip.style.background = tk.color; chip.style.color = '#fff'; }
      chip.innerHTML = `<b>${trackShort(i)}</b><small>${soundNames[i] || ''}</small>`;
      chip.onclick = () => selectTrack(i);
      seqTrackChips.appendChild(chip);
    });
  }
  onTracks(buildSeqChips);

  // ---- note engine ----
  let busy = false;
  function setBusy(v, msg) { busy = v; seqBody.classList.toggle('busy', v); if (msg) seqMsg.textContent = msg; }
  // v9at: a drum step keeps note, velocity, retrigger (ratchet), micro timing (nudge) and gate; chance is read on its own (70 6p ss)
  function stepOf(d) { return d && d.length >= 6 ? { note: d[0], vel: d[1], rt: d[2], mt: d[3], gate: (d[4] << 7) | d[5] } : false; }
  async function readStep(p, s) {
    const d = await askRetry(SEQTRAK.STEP.readAddr(p, s), 450, 2);
    if (d === null) return;
    const was = steps[p][s];
    steps[p][s] = stepOf(d);
    if (was && steps[p][s] && was.ch != null) steps[p][s].ch = was.ch;
    paintStep(p, s);
  }
  // v9ac: whatever is read from the unit for a track's selected clip also says whether that clip holds notes (notes added on the SEQTRAK itself)
  function markHas(p, v) { try { if (typeof patSel[p] === 'number') { setHas(p, patSel[p], v); paintHas(); } } catch (e) {} }
  async function readRoll(p) {
    const list = [];
    for (let idx = 0; idx < 1024; idx++) {
      const d = await askRetry(SEQTRAK.ROLL.readAddr(p, idx), 450, 3);
      if (d === null) return null;                      // lost replies: don't trust a partial list
      if (d.length < 8) break;                          // empty reply = end of the list
      list.push({ idx, time: (d[0] << 7) | d[1], type: d[2], note: d[3], vel: d[4], gate: (d[6] << 7) | d[7] });
    }
    rollEvents[p] = list.filter(e => e.type === 0);
    markHas(p, rollEvents[p].length > 0);
    return list;
  }
  let readToken = 0;
  async function readSteps() {                           // (re)read the selected track from the unit
    if (!MIDIManager.isConnected()) { renderSeq(); return; }
    const tok = ++readToken, p = seqTrack;
    if (isDrumPart(p)) {
      renderSeq();
      for (let s = 0; s < Math.min(seqLen, 128); s++) { if (tok !== readToken) return; await readStep(p, s); }
      { const rd = steps[p].slice(0, Math.min(seqLen, 128)); if (rd.some(v => v)) markHas(p, true); else if (rd.every(v => v === false)) markHas(p, false); }
    } else {
      setBusy(true, 'Reading the pattern from the SEQTRAK...');
      const ok = await readRoll(p);
      if (tok !== readToken) return;
      setBusy(false, ok ? '' : 'Some replies were lost - tap the track again to re-read.');
      renderSeq();
    }
  }
  // edits on roll tracks: delete (highest index first) + add, then re-read the list (indices shift)
  async function rollWrite(p, removeEvents, addNotes) {
    [...removeEvents].sort((x, y) => y.idx - x.idx).forEach(e => MIDIManager.send(SEQTRAK.ROLL.del(p, e.idx)));
    addNotes.forEach(n => MIDIManager.send(SEQTRAK.ROLL.addNote(p, Math.max(0, Math.round(n.time)), n.note, n.vel || 100, Math.max(1, Math.round(n.gate || TPS)))));
    await new Promise(r => setTimeout(r, 150 + 10 * (removeEvents.length + addNotes.length)));
    await readRoll(p);
  }
  async function rollEdit(p, removeEvents, addNotes) {
    if (busy) return;
    pushUndo('note edit on track ' + (p + 1), [snapTrack(p)]);
    setBusy(true, 'Writing to the SEQTRAK...');
    await rollWrite(p, removeEvents, addNotes);
    setBusy(false, '');
    renderSeq();
  }

  // ---- UNDO + CLEAR TRACK / CLEAR ALL (v9h) ----
  // UNDO puts back what the app itself changed (pads, chords, piano roll, ROLL, clears). It keeps a copy of the track's
  // pattern from before each change. Edits made on the SEQTRAK's own keys are not seen. Drum step locks are not kept.
  const undoStack = [];
  const UNDO_MAX = 30;
  const undoBtn = document.getElementById('seq-undo');
  function paintUndo() {
    if (!undoBtn) return;
    undoBtn.disabled = !undoStack.length;
    undoBtn.title = undoStack.length ? 'Undo: ' + undoStack[undoStack.length - 1].label : 'Nothing to undo';
  }
  function snapTrack(p) {
    if (isDrumPart(p)) return { p, pat: patSel[p], drum: true, steps: steps[p].map(v => (v ? { ...v } : v)) };
    if (rollEvents[p] === null) return null;
    return { p, pat: patSel[p], drum: false, notes: rollEvents[p].map(e => ({ time: e.time, note: e.note, vel: e.vel, gate: e.gate })) };
  }
  function pushUndo(label, snaps) {
    snaps = snaps.filter(Boolean);
    if (!snaps.length) return;
    undoStack.push({ label, snaps });
    if (undoStack.length > UNDO_MAX) undoStack.shift();
    paintUndo();
  }
  async function restoreSnap(sn) {
    const p = sn.p;
    if (!sn.drum) { await rollWrite(p, rollEvents[p] || [], sn.notes); return; }
    for (let s = 0; s < 128; s++) {
      const want = sn.steps[s], cur = steps[p][s];
      if (want === null) continue;                                   // was never read: leave it alone
      if (cur !== null && !want && !cur) continue;
      if (want && cur && ['note', 'vel', 'gate', 'rt', 'mt', 'ch'].every(k => want[k] === cur[k])) continue;
      if (cur !== false) MIDIManager.send(SEQTRAK.STEP.del(p, s));
      if (want) { MIDIManager.send(SEQTRAK.STEP.add(p, s, want.note, want.vel, want.gate)); stepExtras(p, s, want); }
      steps[p][s] = want ? { ...want } : false;
      await sleep(8);
    }
  }
  async function undoLast() {
    if (busy) return;
    const u = undoStack[undoStack.length - 1];
    if (!u) { seqMsg.textContent = 'Nothing to undo.'; return; }
    if (!MIDIManager.isConnected()) { seqMsg.textContent = 'Not connected - nothing undone.'; return; }
    const off = u.snaps.find(sn => patSel[sn.p] !== sn.pat);
    if (off) { seqMsg.textContent = 'That undo is for pattern ' + (off.pat + 1) + ' on track ' + (off.p + 1) + ' - switch back to it first.'; return; }
    undoStack.pop();
    setBusy(true, 'Undoing: ' + u.label + '...');
    for (const sn of u.snaps) await restoreSnap(sn);
    await sleep(150);
    setBusy(false, 'Undone: ' + u.label + '.');
    paintUndo();
    readSteps();
  }
  // one message per track clears its pattern (01 1p 37, value = pattern slot); notes only, volumes and mutes stay
  async function clearPatterns(parts, label) {
    if (busy) return;
    if (!MIDIManager.isConnected()) { seqMsg.textContent = 'Not connected - nothing cleared.'; return; }
    readToken++;                                                     // stop any read still running
    setBusy(true, 'Keeping a copy for UNDO...');
    const snaps = [];
    for (const p of parts) {
      const ps = await askRetry(SEQTRAK.PATTERN_SELECT(p).addr, 450, 2);
      if (ps && ps.length) patSel[p] = ps[0];
      if (isDrumPart(p)) {
        const ln = await askRetry(SEQTRAK.PATTERN_STEPS(p, patSel[p]), 450, 2);
        const n = ln && ln.length >= 2 ? Math.max(1, Math.min(128, (ln[0] << 7) | ln[1])) : (trackLen[p] || 16);
        for (let s = 0; s < n; s++) {
          const d = await askRetry(SEQTRAK.STEP.readAddr(p, s), 450, 2);
          if (d !== null) steps[p][s] = stepOf(d);
        }
      } else await readRoll(p);
      snaps.push(snapTrack(p));
    }
    pushUndo(label, snaps);
    seqMsg.textContent = 'Clearing...';
    for (const p of parts) {
      MIDIManager.send(SEQTRAK.buildParam([0x01, 0x10 | p, 0x37], patSel[p]));
      if (isDrumPart(p)) steps[p].fill(false); else rollEvents[p] = [];
      await sleep(40);
    }
    await sleep(250);
    setBusy(false, label + ' - done. UNDO puts it back.');
    readSteps();
  }
  if (undoBtn) undoBtn.onclick = undoLast;
  const clrTrackBtn = document.getElementById('seq-clear-track');
  if (clrTrackBtn) clrTrackBtn.onclick = () => clearPatterns([seqTrack], 'Clear track ' + (seqTrack + 1));
  const clrAllBtn = document.getElementById('seq-clear-all');
  if (clrAllBtn) clrAllBtn.onclick = () => { if (confirm('Clear the pattern now playing on ALL 11 tracks?')) clearPatterns([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'Clear all tracks'); };
  paintUndo();
  async function loadTrack() {
    const p = seqTrack;
    if (MIDIManager.isConnected()) {
      const ps = await askRetry(SEQTRAK.PATTERN_SELECT(p).addr, 450, 2);
      if (ps && ps.length) patSel[p] = ps[0];
      const ln = await askRetry(SEQTRAK.PATTERN_STEPS(p, patSel[p]), 450, 2);
      if (ln && ln.length >= 2) seqLen = Math.max(1, Math.min(128, (ln[0] << 7) | ln[1]));
      trackLen[p] = seqLen;
    }
    document.querySelectorAll('.pattern-btn').forEach(b => b.classList.toggle('active', +b.dataset.pattern === patSel[p]));
    document.querySelectorAll('.len-btn').forEach(b => b.classList.toggle('active', +b.dataset.len === seqLen));
    readSteps();
  }

  // ---- mode tabs ----
  document.querySelectorAll('.seq-mode').forEach(b => b.addEventListener('click', () => {
    seqMode = b.dataset.mode;
    document.querySelectorAll('.seq-mode').forEach(x => x.classList.toggle('active', x === b));
    renderSeq();
  }));
  function renderSeq() {
    unreg(seqBody);
    seqBody.innerHTML = '';
    seqBody.dataset.mode = seqMode;
    if (seqMode === 'mono' || seqMode === 'poly') renderStep();
    else if (seqMode === 'chord') renderChords();
    else if (seqMode === 'multi') renderMulti();
    else if (seqMode === 'stoch') renderStoch();
    else renderRoll();
    // v9au: the DRAG EDITS bar sits above whichever pad grid the page drew (STEP, CHORD, STOCHASTIC, MULTITRACK)
    const pg = seqBody.querySelector('.pad64, .mt');
    if (pg && !seqBody.querySelector('.step-edit')) pg.before(stepModeBar(!!seqBody.querySelector('.mt') || isDrumPart(seqTrack)));
    if (stepEdit === 'ch') { if (seqBody.querySelector('.mt')) drumParts().forEach(q => readChances(q)); else if (isDrumPart(seqTrack)) readChances(seqTrack); }
    paintPlayhead();
  }

  // ======================= STEP =======================
  let pickNote = 60;
  // the 64 pads, shared by MONO / POLY / CHORD / STOCHASTIC
  function makePads(onTap) {
    const p = seqTrack, tk = SEQTRAK.TRACKS[p];
    const grid = document.createElement('div'); grid.className = 'pad64';
    const rows = Math.max(4, Math.ceil(seqLen / 16));                    // v9o: 64 pads, 128 only at 128 steps
    grid.style.setProperty('--rows', rows);
    for (let s = 0; s < rows * 16; s++) {
      const btn = document.createElement('button');
      btn.className = 'seq-step' + (s % 4 === 0 ? ' beat-start' : '') + (s % 16 === 0 ? ' bar-start' : '') + (s >= seqLen ? ' off' : '');
      btn.dataset.step = s;
      btn.style.setProperty('--tk-color', tk.color);
      btn.innerHTML = `<i>${s + 1}</i><b class="vf"></b><span></span><u></u>`;
      btn.onclick = () => { if (btn._velDrag) { btn._velDrag = false; return; } if (s < seqLen) onTap(s); };
      if (isDrumPart(p)) velDrag(btn, p, s); else rollDrag(btn, p, s);   // v9au: drag edits on every pad page
      grid.appendChild(btn);
    }
    return grid;
  }
  // v9as/v9at: STEP EDIT modes for drum hits - pick a mode, then press a lit pad and drag up/down (or right/left); a plain tap still adds/removes
  // VELOCITY 70 1p 01, NUDGE (micro timing, 60 = centre) 70 1p 00, RATCHET (retrigger 0-4) 70 1p 03, CHANCE (8 levels) 70 1p 04 - verified on hardware (seqtrak-docs)
  // GATE and PITCH (note number) have no change command: the step is deleted and re-added, then its other settings are put back
  const STEP_MODES = [['vel', 'VELOCITY'], ['gate', 'GATE'], ['mt', 'NUDGE'], ['rt', 'RATCHET'], ['ch', 'CHANCE'], ['note', 'PITCH']];
  let stepEdit = 'vel'; try { stepEdit = localStorage.getItem('fbStepEdit') || 'vel'; } catch (e) {}
  if (!STEP_MODES.some(m => m[0] === stepEdit)) stepEdit = 'vel';
  const RT_NAMES = ['OFF', 'x2', 'x3', 'x3T', 'x4'];
  const STEP_RANGE = { vel: [1, 127, 2], gate: [15, 1920, 4], mt: [0, 119, 2], rt: [0, 4, 22], ch: [0, 7, 16], note: [36, 84, 6] };   // min, max, px per unit (gate: px per 15 ticks = 1/8 step)
  const stepDef = k => ({ vel: 100, gate: TPS, mt: 60, rt: 0, ch: 0, note: 60 })[k];
  function stepLabel(k, v) {
    if (k === 'vel') return String(v);
    if (k === 'gate') return (Math.round(v / TPS * 100) / 100) + ' st';
    if (k === 'mt' || k === 'note') return (v - 60 > 0 ? '+' : '') + (v - 60);
    if (k === 'rt') return RT_NAMES[v] || String(v);
    if (k === 'ch') return Math.round((8 - v) / 8 * 100) + '%';
    return String(v);
  }
  function stepFrac(k, v) {             // how full the pad looks (1 = full)
    if (k === 'vel') return v / 127;
    if (k === 'ch') return (8 - v) / 8;
    if (k === 'gate') return Math.min(1, v / (4 * TPS));
    return 1;
  }
  // after an add (which resets them on the unit) put retrigger, micro timing and chance back
  function stepExtras(p, s, st) {
    if (st.rt) MIDIManager.send(SEQTRAK.STEP.set(p, 0x03, s, st.rt));
    if (st.mt != null && st.mt !== 60) MIDIManager.send(SEQTRAK.STEP.set(p, 0x00, s, st.mt));
    if (st.ch) MIDIManager.send(SEQTRAK.STEP.set(p, 0x04, s, st.ch));
  }
  function writeStepAttr(p, s, k, v) {
    const st = steps[p][s]; if (!st) return;
    const next = { ...st, [k]: v };
    if (k === 'vel') MIDIManager.send(SEQTRAK.STEP.set(p, 0x01, s, v));
    else if (k === 'mt') MIDIManager.send(SEQTRAK.STEP.set(p, 0x00, s, v));
    else if (k === 'rt') MIDIManager.send(SEQTRAK.STEP.set(p, 0x03, s, v));
    else if (k === 'ch') MIDIManager.send(SEQTRAK.STEP.set(p, 0x04, s, v));
    else { MIDIManager.send(SEQTRAK.STEP.del(p, s)); MIDIManager.send(SEQTRAK.STEP.add(p, s, next.note, next.vel, next.gate)); stepExtras(p, s, next); }
    steps[p][s] = next;
  }
  async function readChance(p, s) {
    const d = await askRetry(SEQTRAK.STEP.chanceAddr(p, s), 450, 2);
    if (d && d.length && steps[p][s]) { steps[p][s].ch = d[0]; paintStep(p, s); }
  }
  async function readChances(p) {
    if (!MIDIManager.isConnected()) return;
    for (let s = 0; s < Math.min(Math.max(seqLen, trackLen[p] || 0), 128); s++) if (steps[p][s] && steps[p][s].ch == null && stepEdit === 'ch') await readChance(p, s);
  }
  function velDrag(btn, p, s) {
    let d = null;
    btn.addEventListener('pointerdown', e => {
      const st = steps[p][s]; if (!st || busy) return;
      const k = stepEdit, v0 = st[k] == null ? stepDef(k) : st[k];
      d = { x: e.clientX, y: e.clientY, k, v0, v: v0, moved: false, id: e.pointerId };
    });
    btn.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dist = (d.y - e.clientY) + (e.clientX - d.x);
      if (!d.moved && Math.abs(dist) < 8) return;
      if (!d.moved) { d.moved = true; try { btn.setPointerCapture(e.pointerId); } catch (x) {} btn.classList.add('veldrag'); }
      e.preventDefault();
      const [lo, hi, per] = STEP_RANGE[d.k];
      const v = d.k === 'gate' ? d.v0 + Math.round(dist / per) * 15 : d.v0 + Math.round(dist / per) * (d.k === 'ch' ? -1 : 1);
      d.v = Math.max(lo, Math.min(hi, v));
      paintVel(btn, d.k, d.v, true);
    });
    const end = e => {
      if (!d || e.pointerId !== d.id) return;
      const dd = d; d = null; btn.classList.remove('veldrag');
      if (!dd.moved) return;
      btn._velDrag = true; setTimeout(() => { btn._velDrag = false; }, 400);
      const st = steps[p][s]; const cur = st ? (st[dd.k] == null ? stepDef(dd.k) : st[dd.k]) : null;
      if (!st || dd.v === cur) { paintStep(p, s); return; }
      pushUndo(STEP_MODES.find(m => m[0] === dd.k)[1].toLowerCase() + ' on track ' + (p + 1), [snapTrack(p)]);
      writeStepAttr(p, s, dd.k, dd.v);
      if (dd.k === 'vel' || dd.k === 'note') { const n = dd.k === 'note' ? dd.v : 60, v = steps[p][s].vel; MIDIManager.send(new Uint8Array([0x90 | p, n, v])); setTimeout(() => MIDIManager.send(new Uint8Array([0x80 | p, n, 0])), 200); }
      paintStep(p, s);
      setTimeout(() => { const keep = steps[p][s] && steps[p][s].ch; readStep(p, s).then(() => { if (steps[p][s] && keep != null && steps[p][s].ch == null) steps[p][s].ch = keep; if (dd.k === 'ch') readChance(p, s); }); }, 250);
    };
    btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
  }
  function paintVel(b, k, v, live) {
    const f = b.querySelector('.vf'); if (!f) return;
    f.style.height = v == null ? '0' : ((1 - stepFrac(k, v)) * 100) + '%';
    const sp = b.querySelector('span'); if (!sp) return;
    sp.textContent = v == null ? '' : (live || v !== stepDef(k)) ? stepLabel(k, v) : '';
  }
  const SYNTH_MODES = ['vel', 'gate', 'mt', 'note'];
  const synthEdit = () => (SYNTH_MODES.includes(stepEdit) ? stepEdit : 'vel');
  function stepModeBar(drum) {
    const w = document.createElement('div'); w.className = 'step-edit';
    const l = document.createElement('span'); l.className = 'pr-lbl'; l.textContent = 'DRAG EDITS'; w.appendChild(l);
    const modes = drum ? STEP_MODES : STEP_MODES.filter(m => SYNTH_MODES.includes(m[0]));
    const cur = drum ? stepEdit : synthEdit();
    w.appendChild(Knob.segment(modes.map(m => m[1]), modes.findIndex(m => m[0] === cur), i => {
      stepEdit = modes[i][0]; try { localStorage.setItem('fbStepEdit', stepEdit); } catch (e) {}
      renderSeq();
    }));
    return w;
  }
  // v9au: the same drag on SYNTH / DX / SAMPLER pads (MONO, POLY, CHORD, STOCHASTIC). A pad's notes move together:
  // VELOCITY and GATE shift every note on the pad by the same amount, NUDGE moves them early/late (up to half a step), PITCH transposes them.
  function rollDrag(btn, p, s) {
    let d = null;
    btn.addEventListener('pointerdown', e => {
      const here = stepContents(p, s); if (!here || !here.length || busy || rollEvents[p] === null) return;
      const k = synthEdit(), e0 = here[0];
      const v0 = k === 'mt' ? e0.time - (s * TPS + rollOff(p)) + 60 : e0[k];
      d = { x: e.clientX, y: e.clientY, k, v0, v: v0, moved: false, id: e.pointerId, here };
      btn.classList.add('has-roll');
    });
    btn.addEventListener('pointermove', e => {
      if (!d || e.pointerId !== d.id) return;
      const dist = (d.y - e.clientY) + (e.clientX - d.x);
      if (!d.moved && Math.abs(dist) < 8) return;
      if (!d.moved) { d.moved = true; try { btn.setPointerCapture(e.pointerId); } catch (x) {} btn.classList.add('veldrag'); }
      e.preventDefault();
      const [lo, hi, per] = d.k === 'note' ? [0, 127, 6] : d.k === 'mt' ? [1, 119, 2] : STEP_RANGE[d.k];
      const v = d.k === 'gate' ? d.v0 + Math.round(dist / per) * 15 : d.v0 + Math.round(dist / per);
      d.v = Math.max(lo, Math.min(hi, v));
      const sp = btn.querySelector('span');
      if (sp) sp.textContent = d.k === 'note' ? (d.here.length > 1 ? ((d.v - d.v0 > 0 ? '+' : '') + (d.v - d.v0)) : noteName(d.v)) : stepLabel(d.k, d.v);
      const f = btn.querySelector('.vf'); if (f) f.style.height = ((1 - stepFrac(d.k, d.v)) * 100) + '%';
    });
    const end = e => {
      if (!d || e.pointerId !== d.id) return;
      const dd = d; d = null; btn.classList.remove('veldrag');
      if (!dd.moved) return;
      btn._velDrag = true; setTimeout(() => { btn._velDrag = false; }, 400);
      const dv = dd.v - dd.v0;
      if (!dv) { paintStep(p, s); return; }
      const total = seqLen * TPS, cl = (x, a, b) => Math.max(a, Math.min(b, x));
      const out = dd.here.map(e => ({
        time: dd.k === 'mt' ? cl(e.time + dv, 0, total - 1) : e.time,
        note: dd.k === 'note' ? cl(e.note + dv, 0, 127) : e.note,
        vel: dd.k === 'vel' ? cl(e.vel + dv, 1, 127) : e.vel,
        gate: dd.k === 'gate' ? cl(e.gate + dv, 15, 16383) : e.gate,
      }));
      if (dd.k === 'vel' || dd.k === 'note') { out.forEach(n => MIDIManager.send(new Uint8Array([0x90 | p, n.note, n.vel]))); setTimeout(() => out.forEach(n => MIDIManager.send(new Uint8Array([0x80 | p, n.note, 0]))), 250); }
      rollEdit(p, dd.here, out);
    };
    btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
  }

  function paintAllSteps() { for (let s = 0; s < Math.min(seqLen, 128); s++) paintStep(seqTrack, s); }
  function renderStep() {
    const p = seqTrack, drum = isDrumPart(p);
    seqBody.appendChild(makePads(toggleStep));
    seqBody.appendChild(padRow());
    paintAllSteps();
    seqMsg.textContent = drum ? 'Tap a pad to add or remove a hit. Pick what DRAG EDITS, then press a lit pad and drag up/down (VELOCITY, GATE length, NUDGE early/late, RATCHET x2-x4, CHANCE, PITCH). Bottom row: tap a drum to hear it and switch to it.'
      : seqMode === 'poly' ? 'POLY: pick notes on the bottom row and stack them on a pad. Tap a pad again with the same note to take that note off.'
      : 'MONO: pick a note on the bottom row, then tap pads - one note per pad. Tap it again to clear.';
  }
  // bottom row of pads: the drum tracks (drum track selected) or a chromatic octave (synth / DX / sampler)
  function padRow() {
    const p = seqTrack, w = document.createElement('div'); w.className = 'pad-row';
    const mk = (html, cls, fn, color) => { const b = document.createElement('button'); b.className = 'pad ' + cls; b.innerHTML = html; if (color) b.style.setProperty('--kc', color); b.onclick = fn; w.appendChild(b); return b; };
    if (isDrumPart(p)) {
      SEQTRAK.TRACKS.forEach((tk, i) => {
        if (!isDrumPart(i)) return;
        mk(`<b>${trackShort(i)}</b><small>${soundNames[i] || ''}</small>`, 'drum' + (i === p ? ' on' : ''), () => { previewNotes([60], i, 200); if (i !== seqTrack) selectTrack(i); }, tk.color);
      });
    } else {
      const base = Math.floor(pickNote / 12) * 12, color = SEQTRAK.TRACKS[p].color;
      mk('◀ OCT', 'oct', () => { pickNote = Math.max(0, pickNote - 12); renderSeq(); });
      for (let n = base; n <= base + 12 && n <= 127; n++) {
        const black = NOTE_NAMES[n % 12].includes('#');
        mk(`<b>${noteName(n)}</b>`, 'note' + (black ? ' black' : '') + (n === pickNote ? ' on' : ''), () => { pickNote = n; previewNotes([n], p, 250); renderSeq(); }, color);
      }
      mk('OCT ▶', 'oct', () => { pickNote = Math.min(115, pickNote + 12); renderSeq(); });
    }
    return w;
  }
  function stepContents(p, s) {
    if (isDrumPart(p)) return steps[p][s];
    const ev = rollEvents[p];
    if (!ev) return null;
    const here = ev.filter(e => Math.floor((e.time - rollOff(p) + TPS / 2) / TPS) === s);
    return here.length ? here : false;
  }
  function paintStep(p, s) {
    const mc = seqBody.querySelector(`.mt-cell[data-track="${p}"][data-step="${s}"]`);
    if (mc) { const v = steps[p][s]; mc.classList.toggle('on', !!v); mc.classList.toggle('unknown', v === null); paintVel(mc, stepEdit, v ? (v[stepEdit] == null ? (stepEdit === 'ch' ? null : stepDef(stepEdit)) : v[stepEdit]) : null, false); }
    if (p !== seqTrack) return;
    const b = seqBody.querySelector(`.pad64 .seq-step[data-step="${s}"]`);
    if (!b) return;
    const st = stepContents(p, s);
    b.classList.toggle('on', !!st); b.classList.toggle('unknown', st === null);
    let txt = '';
    if (!isDrumPart(p) && st) txt = st.length > 2 ? chordName(st.map(e => e.note)) : st.map(e => noteName(e.note)).join(' ');
    b.querySelector('span').textContent = txt;
    if (!isDrumPart(p)) { b.classList.toggle('has-roll', !!(st && st.length)); const f = b.querySelector('.vf'); if (f) f.style.height = st && synthEdit() === 'vel' ? ((1 - Math.max(...st.map(e => e.vel)) / 127) * 100) + '%' : '0'; }
    if (isDrumPart(p)) paintVel(b, stepEdit, st ? (st[stepEdit] == null ? (stepEdit === 'ch' ? null : stepDef(stepEdit)) : st[stepEdit]) : null, false);
  }
  function toggleDrum(p, s) {
    pushUndo('step on track ' + (p + 1), [snapTrack(p)]);
    const st = steps[p][s];
    if (st) MIDIManager.send(SEQTRAK.STEP.del(p, s));
    else MIDIManager.send(SEQTRAK.STEP.add(p, s, 60, 100, TPS));
    steps[p][s] = st ? false : { note: 60, vel: 100, gate: TPS };
    paintStep(p, s);
    setTimeout(() => readStep(p, s), 250);
  }
  function toggleStep(s) {
    const p = seqTrack;
    if (isDrumPart(p)) { toggleDrum(p, s); return; }
    if (rollEvents[p] === null) return;
    const here = stepContents(p, s) || [];
    const mine = here.find(e => e.note === pickNote);
    const add = { time: s * TPS + rollOff(p), note: pickNote, vel: 100, gate: TPS };
    if (seqMode === 'poly') { if (mine) rollEdit(p, [mine], []); else rollEdit(p, [], [add]); }
    else if (mine && here.length === 1) rollEdit(p, here, []);      // MONO: same note again = clear
    else rollEdit(p, here, [add]);                                  // MONO: one note per pad
  }
  function previewNotes(notes, ch, ms) {
    notes.forEach(n => MIDIManager.send(new Uint8Array([0x90 | ch, n & 0x7F, 100])));
    setTimeout(() => notes.forEach(n => MIDIManager.send(new Uint8Array([0x80 | ch, n & 0x7F, 0]))), ms || 350);
  }
  // ======================= CHORDS =======================
  const SCALES = { 'Major': [0, 2, 4, 5, 7, 9, 11], 'Minor': [0, 2, 3, 5, 7, 8, 10], 'Dorian': [0, 2, 3, 5, 7, 9, 10], 'Mixolydian': [0, 2, 4, 5, 7, 9, 10],
    'Phrygian': [0, 1, 3, 5, 7, 8, 10], 'Lydian': [0, 2, 4, 6, 7, 9, 11], 'Harm Minor': [0, 2, 3, 5, 7, 8, 11], 'Melodic Minor': [0, 2, 3, 5, 7, 9, 11] };
  const CHORD_TYPES = { 'TRIAD': [0, 2, 4], '7TH': [0, 2, 4, 6], '9TH': [0, 2, 4, 6, 8], 'SUS2': [0, 1, 4], 'SUS4': [0, 3, 4], '6TH': [0, 2, 4, 5], 'POWER': 'power' };
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const cs = { key: 0, scale: 'Minor', type: '7TH', oct: 3, inv: 0, spread: false, len: 4, brush: null, genre: 'Piano House', prog: 0 };
  try { Object.assign(cs, JSON.parse(localStorage.getItem('fbChordSettings') || '{}'), { brush: null }); } catch (e) {}
  const saveCs = () => { try { const { brush, ...keep } = cs; localStorage.setItem('fbChordSettings', JSON.stringify(keep)); } catch (e) {} };

  function voice(notes) {
    notes = [...notes].sort((a, b) => a - b);
    for (let i = 0; i < cs.inv; i++) { const lo = notes.shift(); notes.push(lo + 12); }
    if (cs.spread && notes.length >= 3) notes[1] += 12;
    return notes.sort((a, b) => a - b).filter(n => n >= 0 && n <= 127);
  }
  const QUAL = [[[0, 4, 7], ''], [[0, 3, 7], 'm'], [[0, 3, 6], 'dim'], [[0, 4, 8], 'aug'], [[0, 2, 7], 'sus2'], [[0, 5, 7], 'sus4'], [[0, 4, 7, 11], 'maj7'],
    [[0, 3, 7, 10], 'm7'], [[0, 4, 7, 10], '7'], [[0, 3, 6, 10], 'm7b5'], [[0, 4, 7, 9], '6'], [[0, 3, 7, 9], 'm6'], [[0, 4, 7, 11, 2], 'maj9'], [[0, 3, 7, 10, 2], 'm9'],
    [[0, 4, 7, 10, 2], '9'], [[0, 4, 7, 2], 'add9'], [[0, 3, 7, 2], 'madd9'], [[0, 4, 7, 11, 2, 9], 'maj13'], [[0, 3, 7, 10, 2, 5], 'm11'], [[0, 7], '5']];
  function chordName(notes) {
    const pcs = [...new Set(notes.map(n => n % 12))];
    const bass = Math.min(...notes) % 12;
    for (const root of [bass, ...pcs.filter(x => x !== bass)]) {
      const iv = pcs.map(x => (x - root + 12) % 12).sort((a, b) => a - b);
      for (const [q, nm] of QUAL) if (q.length === iv.length && [...q].sort((a, b) => a - b).every((v, i) => v === iv[i]))
        return NOTE_NAMES[root] + nm + (root !== bass ? '/' + NOTE_NAMES[bass] : '');
    }
    return notes.map(n => NOTE_NAMES[n % 12]).join('');
  }
  // chords already in the pattern: events grouped by start time
  function chordBlocks(p) {
    const ev = rollEvents[p] || [], byT = new Map();
    ev.forEach(e => { if (!byT.has(e.time)) byT.set(e.time, []); byT.get(e.time).push(e); });
    return [...byT.entries()].sort((a, b) => a[0] - b[0]).map(([t, es]) => ({ time: t, step: Math.floor(t / TPS), len: Math.max(1, Math.round(Math.max(...es.map(e => e.gate)) / TPS)), events: es, name: chordName(es.map(e => e.note)) }));
  }
  function placeChord(step, notes, lenSteps) {
    const p = seqTrack;
    const end = step + lenSteps;
    const clash = (rollEvents[p] || []).filter(e => { const s = Math.floor(e.time / TPS); return s >= step && s < end; });
    rollEdit(p, clash, notes.map(n => ({ time: step * TPS + rollOff(p), note: n, vel: 100, gate: lenSteps * TPS - 10 })));
  }
  // ---- the SEQTRAK's own chord mode: 7 chords (up to 4 notes each) per scale, per track (SYNTH 1/2, DX) ----
  const proj = { scale: 0, key: 0 };                      // project scale 30 40 7E (0-7), key 30 40 7F (0-11)
  const chordSets = {};                                   // 'part:scale' -> 7 x [n1, n2, n3, n4] as stored (0 = no note)
  let chordPad = 0, chordTok = 0;
  const chordKey = p => p + ':' + proj.scale;
  const hasChords = p => p >= 7 && p <= 9;
  async function readChords(p) {
    const tok = ++chordTok;
    const sc = await askRetry(SEQTRAK.SCALE.addr, 450, 2); if (sc && sc.length) proj.scale = sc[0] & 7;
    const ky = await askRetry(SEQTRAK.KEY.addr, 450, 2); if (ky && ky.length) proj.key = Math.max(0, Math.min(11, ky[0] - 0x40));
    const set = [];
    for (let pad = 0; pad < 7; pad++) {
      const notes = [];
      for (let n = 0; n < 4; n++) {
        if (tok !== chordTok) return;
        const d = await askRetry(SEQTRAK.CHORD_NOTE(p, proj.scale, pad, n), 400, 2);
        notes.push(d && d.length ? d[0] : 0);
      }
      set.push(notes);
    }
    chordSets[chordKey(p)] = set;
    if (seqMode === 'chord' && p === seqTrack) renderSeq();
  }
  // notes a chord pad plays (the project key moves every chord up, like the unit's keys)
  const chordNotes = (p, pad) => (((chordSets[chordKey(p)] || [])[pad]) || []).filter(n => n > 0).map(n => Math.min(127, n + proj.key));
  let chordEdit = false;
  function renderChords() {
    const p = seqTrack, tk = SEQTRAK.TRACKS[p];
    if (!hasChords(p)) { seqMsg.textContent = 'The SEQTRAK has chords on SYNTH 1, SYNTH 2 and DX - pick one of those tracks.'; return; }
    const set = chordSets[chordKey(p)];
    if (!set) {
      seqMsg.textContent = MIDIManager.isConnected() ? 'Reading the chords from the SEQTRAK...' : 'Connect the SEQTRAK to see its chords.';
      if (MIDIManager.isConnected()) readChords(p);
      return;
    }
    seqMsg.textContent = 'CHORD: the bottom row is the SEQTRAK\'s own 7 chords. Tap one to hear and pick it, then tap pads to place it. Tap a lit pad to clear it.';
    const ctl = document.createElement('div'); ctl.className = 'chd-ctl';
    // CHORD mode on the unit for this track (31 1p 23 = 2): its keys then play these chords
    const modeDef = SEQTRAK.P.monoPoly(p);
    const modeT = Knob.toggle('CHORD MODE ON UNIT', false, v => sendDef(modeDef, v ? 2 : 1));
    modeT.setValue = v => modeT.setOn(v === 2); modeT.opts = modeDef; modeT.classList.add('knob-wrap'); reg(modeDef, modeT);
    ctl.appendChild(modeT);
    requestDefs([modeDef]);
    const sel = (label, opts, val, fn) => {
      const l = document.createElement('label'); l.className = 'chd-sel'; l.innerHTML = `<span>${label}</span>`;
      const s = document.createElement('select');
      opts.forEach(([v, t]) => { const op = document.createElement('option'); op.value = v; op.textContent = t; if (String(v) === String(val)) op.selected = true; s.appendChild(op); });
      s.onchange = () => fn(s.value); l.appendChild(s); ctl.appendChild(l);
    };
    sel('KEY', NOTE_NAMES.map((n, i) => [i, n]), proj.key, v => { proj.key = +v; cs.key = +v; sendDefRaw(SEQTRAK.KEY, 0x40 + proj.key); renderSeq(); });
    sel('SCALE', [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i, 'SCALE ' + (i + 1)]), proj.scale, v => { proj.scale = +v; sendDefRaw(SEQTRAK.SCALE, proj.scale); renderSeq(); });
    sel('LENGTH', [1, 2, 4, 8, 16].map(n => [n, n + (n === 1 ? ' STEP' : ' STEPS')]), cs.len, v => { cs.len = +v; saveCs(); });
    const edT = Knob.toggle('EDIT CHORD NOTES', chordEdit, v => { chordEdit = v; renderSeq(); }); ctl.appendChild(edT);
    const clr = document.createElement('button'); clr.className = 'chd-clear'; clr.textContent = 'CLEAR PATTERN';
    clr.onclick = () => { if (confirm('Clear every note on this track\'s pattern?')) rollEdit(p, rollEvents[p] || [], []); };
    ctl.appendChild(clr);
    seqBody.appendChild(ctl);
    if (chordEdit) {
      const ed = document.createElement('div'); ed.className = 'chd-edit';
      ed.innerHTML = `<span class="chd-lbl">CHORD ${chordPad + 1} NOTES</span>`;
      set[chordPad].forEach((raw, n) => {
        const box = document.createElement('div'); box.className = 'chd-note' + (raw ? '' : ' off');
        const write = v => {
          set[chordPad][n] = v;
          MIDIManager.send(SEQTRAK.buildParam(SEQTRAK.CHORD_NOTE(p, proj.scale, chordPad, n), v));
          const now = chordNotes(p, chordPad); if (now.length) previewNotes(now, p, 500);
          renderSeq();
        };
        const mk = (t, fn) => { const x = document.createElement('button'); x.textContent = t; x.onclick = fn; box.appendChild(x); return x; };
        mk('−', () => write(Math.max(0x24, (raw || 0x3C) - 1)));
        const nm = document.createElement('b'); nm.textContent = raw ? noteName(Math.min(127, raw + proj.key)) : 'OFF'; box.appendChild(nm);
        mk('+', () => write(Math.min(0x60, (raw || 0x3B) + 1)));
        mk(raw ? 'OFF' : 'ON', () => write(raw ? 0 : 0x3C)).className = 'chd-off';
        ed.appendChild(box);
      });
      seqBody.appendChild(ed);
    }
    seqBody.appendChild(makePads(s => {
      if (rollEvents[p] === null) return;
      const here = stepContents(p, s);
      if (here) { rollEdit(p, here, []); return; }
      const notes = chordNotes(p, chordPad);
      if (notes.length) placeChord(s, notes, Math.min(cs.len, seqLen - s));
    }));
    const row = document.createElement('div'); row.className = 'pad-row';
    for (let d = 0; d < 7; d++) {
      const notes = chordNotes(p, d);
      const b = document.createElement('button');
      b.className = 'pad chord' + (d === chordPad ? ' on' : '');
      b.style.setProperty('--kc', tk.color);
      b.innerHTML = `<b>${notes.length ? chordName(notes) : '—'}</b><small>${notes.map(noteName).join(' ')}</small>`;
      b.onclick = () => { chordPad = d; if (notes.length) previewNotes(notes, p, 600); renderSeq(); };
      row.appendChild(b);
    }
    seqBody.appendChild(row);
    paintAllSteps();
  }

  // ======================= MULTITRACK: every drum track at once =======================
  const trackLen = new Array(11).fill(16);
  const drumParts = () => SEQTRAK.TRACKS.map((t, i) => i).filter(isDrumPart);
  let multiTok = 0;
  async function readMulti() {
    if (!MIDIManager.isConnected()) return;
    const tok = ++multiTok;
    for (const p of drumParts()) {
      const ps = await askRetry(SEQTRAK.PATTERN_SELECT(p).addr, 450, 2);
      if (tok !== multiTok) return;
      if (ps && ps.length) patSel[p] = ps[0];
      const ln = await askRetry(SEQTRAK.PATTERN_STEPS(p, patSel[p]), 450, 2);
      if (ln && ln.length >= 2) {
        const n = Math.max(1, Math.min(128, (ln[0] << 7) | ln[1]));
        if (n !== trackLen[p]) { trackLen[p] = n; if (seqMode === 'multi') { renderSeq(); return; } }
      }
    }
    for (const p of drumParts()) for (let s = 0; s < Math.min(trackLen[p], 32); s++) {
      if (tok !== multiTok || seqMode !== 'multi') return;
      if (steps[p][s] === null) await readStep(p, s);
    }
  }
  function renderMulti() {
    const parts = drumParts();
    if (!parts.length) { seqMsg.textContent = 'MULTITRACK shows the drum tracks - there are none right now.'; return; }
    seqMsg.textContent = 'MULTITRACK: every drum track on one grid. Tap a square to add or remove a hit.';
    const cols = Math.min(32, Math.max(16, ...parts.map(p => trackLen[p])));
    const g = document.createElement('div'); g.className = 'mt'; g.style.setProperty('--cols', cols);
    parts.forEach(p => {
      const tk = SEQTRAK.TRACKS[p];
      const r = document.createElement('div'); r.className = 'mt-row'; r.dataset.track = p; r.style.setProperty('--kc', tk.color);
      const lab = document.createElement('button'); lab.className = 'mt-name';
      lab.innerHTML = `<b>${trackShort(p)}</b><small>${soundNames[p] || ''}</small>`;
      lab.onclick = () => previewNotes([60], p, 200);
      r.appendChild(lab);
      for (let s = 0; s < cols; s++) {
        const v = steps[p][s];
        const c = document.createElement('button');
        c.className = 'mt-cell' + (s % 4 === 0 ? ' beat' : '') + (v ? ' on' : '') + (v === null ? ' unknown' : '') + (s >= trackLen[p] ? ' off' : '');
        c.dataset.track = p; c.dataset.step = s;
        c.innerHTML = '<b class="vf"></b><span></span><u></u>';
        c.onclick = () => { if (c._velDrag) { c._velDrag = false; return; } if (s < trackLen[p]) toggleDrum(p, s); };
        velDrag(c, p, s);
        r.appendChild(c);
      }
      g.appendChild(r);
    });
    seqBody.appendChild(g);
    readMulti();
  }

  // ======================= STOCHASTIC: roll the dice, write a pattern =======================
  const sto = { density: 45, octaves: 1, len: 1, source: 0 };
  const scaleSets = {};
  async function scaleNotes() {
    if (!scaleSets[proj.scale]) {
      const out = [];
      for (let i = 0; i < 7; i++) { const d = await askRetry(SEQTRAK.SCALE_NOTE(proj.scale, i), 400, 2); if (d && d.length && d[0]) out.push(d[0]); }
      if (out.length) scaleSets[proj.scale] = out;
    }
    return (scaleSets[proj.scale] || [60, 62, 63, 65, 67, 68, 70]).map(n => n + proj.key);
  }
  async function stochGenerate() {
    const p = seqTrack, dens = sto.density / 100;
    if (!MIDIManager.isConnected() || busy) return;
    if (isDrumPart(p)) {
      pushUndo('ROLL on track ' + (p + 1), [snapTrack(p)]);
      for (let s = 0; s < seqLen; s++) {
        const want = Math.random() < dens * (s % 4 === 0 ? 1.5 : 1), cur = !!steps[p][s];
        if (want !== cur) { MIDIManager.send(want ? SEQTRAK.STEP.add(p, s, 60, 100, TPS) : SEQTRAK.STEP.del(p, s)); steps[p][s] = want ? { note: 60, vel: 100, gate: TPS } : false; }
      }
      renderSeq();
      return;
    }
    if (rollEvents[p] === null) return;
    let pool = sto.source === 1 && hasChords(p) && chordSets[chordKey(p)] ? chordNotes(p, chordPad) : await scaleNotes();
    if (!pool.length) pool = await scaleNotes();
    const shift = (Math.floor(pickNote / 12) - Math.floor(pool[0] / 12)) * 12;
    const add = [];
    for (let s = 0; s < seqLen; s += sto.len) {
      if (Math.random() >= dens * (s % 4 === 0 ? 1.4 : 1)) continue;
      const n = pool[Math.floor(Math.random() * pool.length)] + shift + 12 * Math.floor(Math.random() * sto.octaves);
      add.push({ time: s * TPS + rollOff(p), note: Math.max(0, Math.min(127, n)), vel: 70 + Math.floor(Math.random() * 50), gate: sto.len * TPS - 10 });
    }
    rollEdit(p, rollEvents[p] || [], add);
  }
  function renderStoch() {
    const p = seqTrack, drum = isDrumPart(p);
    seqMsg.textContent = drum ? 'STOCHASTIC: set how busy, tap ROLL and it writes random hits to this drum track. Roll again for another.'
      : 'STOCHASTIC: ROLL writes a random line in the SEQTRAK\'s scale and key. The bottom row picks the octave it starts from.';
    const ctl = document.createElement('div'); ctl.className = 'chd-ctl sto-ctl';
    const dk = Knob.create({ label: 'DENSITY', min: 5, max: 100, def: 45, size: 'sm', color: SEQTRAK.TRACKS[p].color, fmt: v => v + '%', onChange: v => { sto.density = v; } });
    dk.setValue(sto.density); ctl.appendChild(dk);
    const lab = t => { const l = document.createElement('span'); l.className = 'pr-lbl'; l.textContent = t; ctl.appendChild(l); };
    if (!drum) {
      lab('OCTAVES'); ctl.appendChild(Knob.segment(['1', '2', '3'], sto.octaves - 1, i => { sto.octaves = i + 1; }));
      lab('NOTE LENGTH'); ctl.appendChild(Knob.segment(['1', '2', '4'], [1, 2, 4].indexOf(sto.len), i => { sto.len = [1, 2, 4][i]; }));
      if (hasChords(p)) { lab('NOTES FROM'); ctl.appendChild(Knob.segment(['SCALE', 'PICKED CHORD'], sto.source, i => { sto.source = i; if (i === 1 && !chordSets[chordKey(p)]) readChords(p); })); }
    }
    const go = document.createElement('button'); go.className = 'sto-roll'; go.textContent = '🎲 ROLL'; go.onclick = stochGenerate; ctl.appendChild(go);
    const clr = document.createElement('button'); clr.className = 'chd-clear'; clr.textContent = 'CLEAR PATTERN';
    clr.onclick = () => {
      if (!confirm('Clear this track\'s pattern?')) return;
      if (drum) { pushUndo('clear on track ' + (p + 1), [snapTrack(p)]); for (let s = 0; s < seqLen; s++) if (steps[p][s]) { MIDIManager.send(SEQTRAK.STEP.del(p, s)); steps[p][s] = false; } renderSeq(); }
      else rollEdit(p, rollEvents[p] || [], []);
    };
    ctl.appendChild(clr);
    seqBody.appendChild(ctl);
    seqBody.appendChild(makePads(toggleStep));
    seqBody.appendChild(padRow());
    paintAllSteps();
  }

  // ---- playhead: one tick per 16th from the SEQTRAK's clock; the pad being played gets a line of colour,
  // and a pad with something on it flashes a halo as it plays ----
  let playStep = -1, clkCount = 0;
  function paintPlayhead() {
    seqBody.querySelectorAll('.playing').forEach(e => e.classList.remove('playing'));
    const line = seqBody.querySelector('.pr-playline');
    if (!playing || playStep < 0) { if (line) line.style.display = 'none'; return; }
    const flash = b => { b.classList.add('playing'); if (b.classList.contains('on')) { b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit'); } };
    const b = seqBody.querySelector(`.pad64 .seq-step[data-step="${playStep % seqLen}"]`);
    if (b) flash(b);
    seqBody.querySelectorAll('.mt-row').forEach(r => { const c = r.querySelector(`.mt-cell[data-step="${playStep % trackLen[+r.dataset.track]}"]`); if (c) flash(c); });
    if (line) { line.style.display = 'block'; line.style.left = ((playStep % seqLen) / seqLen * 100) + '%'; }
  }
  // v9m: clip launches wait for the bar line. tick16 notes how long a 16th lasts and, on the last 16th of a bar,
  // fires the waiting launches most of a step later, so they land just before the downbeat.
  let lastTickAt = 0, stepMs = 0, playT0 = 0, launchQ = [], launchTimer = null;
  function tick16() {
    if (!playing) return;
    const now = performance.now();
    if (lastTickAt && now - lastTickAt > 40 && now - lastTickAt < 600) stepMs = now - lastTickAt;
    lastTickAt = now;
    playStep++;
    const q = launchSteps();
    if (launchQ.length && q && playStep % q === q - 1 && !launchTimer) launchTimer = setTimeout(flushLaunch, Math.max(0, (stepMs || 115) * 0.72));
    if (launchVisible()) paintPlayhead();
  }
  function flushLaunch() {
    clearTimeout(launchTimer); launchTimer = null;
    if (!launchQ.length) return;
    const list = launchQ; launchQ = [];
    const msgs = list.map(([p, n]) => SEQTRAK.buildParam(SEQTRAK.PATTERN_SELECT(p).addr, n));
    if (MIDIManager.bridgeURL && MIDIManager.bridgeURL()) {             // the bridge takes them all in one go
      const a = new Uint8Array(msgs.reduce((t, m) => t + m.length, 0)); let o = 0; msgs.forEach(m => { a.set(m, o); o += m.length; });
      MIDIManager.send(a);
    } else msgs.forEach(m => MIDIManager.send(m));
    setTimeout(async () => { for (const [p] of list) await confirmPattern(p, list.length <= 3); }, 300);
  }
  function queueLaunch(list) {
    list.forEach(([p, n]) => { launchQ = launchQ.filter(x => x[0] !== p); launchQ.push([p, n]); });
    const q = launchSteps();
    if (!playing || !q) { flushLaunch(); return; }
    const now = performance.now();
    if (stepMs && now - lastTickAt < 600) return;                       // clock is arriving: tick16 fires it on the bar
    if (!playT0) { flushLaunch(); return; }                             // no clock and no start time: launch now
    const bi = document.getElementById('seq-bpm-input');
    const bar = 240000 / (Math.max(20, parseInt(bi && bi.value, 10) || 120)) * q / 16;
    clearTimeout(launchTimer);
    launchTimer = setTimeout(flushLaunch, Math.max(0, bar - ((now - playT0) % bar) - 35));
  }
  // v9p: when a tapped clip / row starts - Settings > CLIP LAUNCH (stored on this device)
  function launchSteps() {
    let v = 'bar'; try { v = localStorage.getItem('fbLaunchQ') || (localStorage.getItem('fbLaunchQuant') === '0' ? 'now' : 'bar'); } catch (e) {}
    return { now: 0, beat: 4, bar: 16, '2bar': 32 }[v] ?? 16;
  }
  function clockIn(b) {                               // F9 = a 16th from the PC bridge; F8 = raw clock (6 per 16th)
    if (b === 0xF9) { tick16(); window.__fbRetroClock && window.__fbRetroClock(6); }
    else { window.__fbRetroClock && window.__fbRetroClock(1); if (++clkCount % 6 === 0) tick16(); }
  }
  seqBody.addEventListener('pointerdown', e => {
    const b = e.target.closest && e.target.closest('.seq-step, .pad, .mt-cell');
    if (b) { b.classList.remove('pressed'); void b.offsetWidth; b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 420); }
  }, true);

  // ======================= PIANO ROLL (MPC style) =======================
  const pr = { tool: 'draw', grid: 120, len: 120, lowest: 48, rows: 36, snap: true, sel: new Set(), vel: 100, clip: null, pending: null, selBox: null, zx: 1 };
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && pr.pending) { pr.pending = null; renderSeq(); } });
  // v9aw: SPACE = play / stop while the sequencer page is open (from swazi-71)
  window.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.repeat || e.target.closest?.('input, textarea, select, [contenteditable]') || !launchVisible()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.target instanceof HTMLElement) e.target.blur();
    if (playing) document.getElementById('clip-stopall')?.click();
    else { MIDIManager.send(new Uint8Array([0xFA])); playStep = 0; clkCount = 0; setPlaying(true); }
  }, true);
  window.addEventListener('keyup', e => {
    if (e.code !== 'Space' || e.target.closest?.('input, textarea, select, [contenteditable]') || !launchVisible()) return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  const PR_HINT = 'LEFT-click adds a note (drag moves it). RIGHT-click deletes a note. MIDDLE-drag highlights notes; right-click the highlight for DELETE / COPY / PASTE / MOVE. TOUCH: a long-press does what right/middle-click does (on a note = delete; on empty then drag = highlight; on the highlight = menu).';
  function inScale(n) { const sc = SCALES[cs.scale] || SCALES.Major; return sc.includes(((n - cs.key) % 12 + 12) % 12); }
  function snapPitch(n) { if (!pr.snap) return n; for (let d = 0; d < 12; d++) { if (inScale(n - d)) return n - d; if (inScale(n + d)) return n + d; } return n; }
  // ---- v9an: pinch zoom on the piano roll (spread sideways = zoom time, spread up/down = fewer, bigger pitch rows) ----
  function setZoomX(z, clientX) {
    const scr = seqBody.querySelector('.pr-scr'), inner = seqBody.querySelector('.pr-inner'); if (!scr || !inner) return;
    z = Math.max(1, Math.min(8, z)); if (Math.abs(z - pr.zx) < 0.001) return;
    const r = scr.getBoundingClientRect(), mid = (clientX == null ? r.left + r.width / 2 : clientX) - r.left;
    const frac = (scr.scrollLeft + mid) / inner.offsetWidth;
    pr.zx = z; inner.style.width = `calc(46px + (100% - 46px) * ${z})`;
    scr.scrollLeft = frac * inner.offsetWidth - mid;
  }
  const pinchPts = new Map(); let pinch = null;
  const inRoll = e => e.target && e.target.closest && e.target.closest('.pr-scr');
  seqBody.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !inRoll(e)) return;
    pinchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinchPts.size === 2) {
      const [a, b] = [...pinchPts.values()];
      pinch = { dx0: Math.abs(a.x - b.x), dy0: Math.abs(a.y - b.y), zx0: pr.zx, rows0: pr.rows, low0: pr.lowest, rows: pr.rows, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
      const g = seqBody.querySelector('.pr-grid'); if (g) g.dispatchEvent(new Event('fbpinch'));
    }
    if (pinch) e.stopPropagation();
  }, true);
  seqBody.addEventListener('pointermove', e => {
    if (!pinchPts.has(e.pointerId)) return;
    pinchPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || pinchPts.size < 2) return;
    e.stopPropagation();
    const [a, b] = [...pinchPts.values()], dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    if (pinch.dx0 > 30) setZoomX(pinch.zx0 * dx / pinch.dx0, (a.x + b.x) / 2);
    // v9ao: two fingers moving together pan the view - sideways scrolls time, up/down shifts the pitch range
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, scr = seqBody.querySelector('.pr-scr');
    if (scr) scr.scrollLeft -= mx - pinch.mx;
    pinch.mx = mx;
    const g = seqBody.querySelector('.pr-grid'), rowH = g ? g.getBoundingClientRect().height / pr.rows : 0;
    if (rowH) {
      const steps = Math.round((my - pinch.my) / rowH);
      if (steps) {
        const lo = Math.max(0, Math.min(127 - pr.rows, pr.lowest + steps));
        pinch.my += steps * rowH;
        if (lo !== pr.lowest) { pr.lowest = lo; pinch.low0 = lo; const sl = scr ? scr.scrollLeft : 0; renderSeq(); const ns = seqBody.querySelector('.pr-scr'); if (ns) ns.scrollLeft = sl; }
      }
    }
    if (pinch.dy0 > 30) pinch.rows = Math.max(12, Math.min(60, Math.round(pinch.rows0 * pinch.dy0 / Math.max(10, dy))));
  }, true);
  const pinchEnd = e => {
    if (!pinchPts.has(e.pointerId)) return;
    pinchPts.delete(e.pointerId);
    if (pinch) { e.stopPropagation(); }
    if (pinch && pinchPts.size === 0) {
      const pc = pinch; pinch = null;
      if (pc.rows !== pr.rows) { const c = pc.low0 + pc.rows0 / 2; pr.rows = pc.rows; pr.lowest = Math.max(0, Math.min(127 - pr.rows, Math.round(c - pr.rows / 2))); const sl = (seqBody.querySelector('.pr-scr') || {}).scrollLeft || 0; renderSeq(); const ns = seqBody.querySelector('.pr-scr'); if (ns) ns.scrollLeft = sl; }
    }
  };
  seqBody.addEventListener('pointerup', pinchEnd, true);
  seqBody.addEventListener('pointercancel', pinchEnd, true);
  function renderRoll() {
    const p = seqTrack, tk = SEQTRAK.TRACKS[p];
    if (!usesRoll(p)) { seqMsg.textContent = 'The piano roll works on SYNTH-type tracks (SYNTH 1/2, DX, SAMPLER, or a drum track re-typed to SYNTH). Use STEP for drum tracks.'; return; }
    seqMsg.textContent = { draw: 'DRAW: ' + PR_HINT + ' Drag a note\'s right edge to change its length.', select: 'SELECT: drag a box round the notes (or tap notes). Tap the highlight for COPY / MOVE / DELETE.', erase: 'ERASE: tap a note to delete it.' }[pr.tool];
    if (pr.pending) seqMsg.textContent = (pr.pending.mode === 'move' ? 'MOVE' : 'PASTE') + ': click, or press and drag then lift, where it should go (once). CANCEL button, right-click or Esc stops.';
    const evs = rollEvents[p] || [];
    const total = seqLen * TPS;
    const wrap = document.createElement('div'); wrap.className = 'pr';
    // toolbar
    const tb = document.createElement('div'); tb.className = 'pr-tb';
    const seg = (labels, idx, fn) => Knob.segment(labels, idx, fn);
    tb.appendChild(seg(['DRAW', 'SELECT', 'ERASE'], ['draw', 'select', 'erase'].indexOf(pr.tool), i => { pr.tool = ['draw', 'select', 'erase'][i]; renderSeq(); }));
    if (pr.pending) { const cb = document.createElement('button'); cb.className = 'pr-cancel'; cb.textContent = 'CANCEL ' + (pr.pending.mode === 'move' ? 'MOVE' : 'PASTE'); cb.onclick = () => { pr.pending = null; renderSeq(); }; tb.appendChild(cb); }
    const grids = [[480, '1/4'], [240, '1/8'], [120, '1/16'], [60, '1/32']];
    const gl = document.createElement('span'); gl.className = 'pr-lbl'; gl.textContent = 'GRID'; tb.appendChild(gl);
    tb.appendChild(seg(grids.map(g => g[1]), grids.findIndex(g => g[0] === pr.grid), i => { pr.grid = grids[i][0]; renderSeq(); }));
    const lens = [[60, '1/32'], [120, '1/16'], [240, '1/8'], [480, '1/4'], [960, '1/2'], [1920, '1 BAR']];
    const ll = document.createElement('span'); ll.className = 'pr-lbl'; ll.textContent = 'LENGTH'; tb.appendChild(ll);
    tb.appendChild(seg(lens.map(g => g[1]), lens.findIndex(g => g[0] === pr.len), i => { pr.len = lens[i][0]; renderSeq(); }));
    const snapT = Knob.toggle(`SCALE ${NOTE_NAMES[cs.key]} ${cs.scale.toUpperCase()}`, pr.snap, v => { pr.snap = v; renderSeq(); }); tb.appendChild(snapT);
    const btn = (t, fn, cls) => { const b = document.createElement('button'); b.className = 'pr-btn' + (cls ? ' ' + cls : ''); b.textContent = t; b.onclick = fn; tb.appendChild(b); return b; };
    btn('▲ OCT', () => { pr.lowest = Math.min(127 - pr.rows, pr.lowest + 12); renderSeq(); });
    btn('▼ OCT', () => { pr.lowest = Math.max(0, pr.lowest - 12); renderSeq(); });
    const selEvs = () => evs.filter(e => pr.sel.has(e.idx));
    const moveSel = (dt, dn) => { const s = selEvs(); if (!s.length) return; pr.sel.clear(); rollEdit(p, s, s.map(e => ({ time: Math.min(total - 1, Math.max(0, e.time + dt)), note: Math.min(127, Math.max(0, e.note + dn)), vel: e.vel, gate: e.gate }))); };
    btn('-12', () => moveSel(0, -12)); btn('-1', () => moveSel(0, -1)); btn('+1', () => moveSel(0, 1)); btn('+12', () => moveSel(0, 12));
    btn('QUANTIZE', () => { const s = selEvs(); if (!s.length) return; pr.sel.clear(); rollEdit(p, s, s.map(e => ({ time: Math.round((e.time - rollOff(p)) / pr.grid) * pr.grid + rollOff(p), note: e.note, vel: e.vel, gate: e.gate }))); });
    btn('ALL', () => { evs.forEach(e => pr.sel.add(e.idx)); renderSeq(); });
    btn('DELETE', () => { const s = selEvs(); pr.sel.clear(); if (s.length) rollEdit(p, s, []); }, 'danger');
    wrap.appendChild(tb);
    // v9ar: VELOCITY TYPES - reshape the velocity of the highlighted notes (all notes on the track when none are highlighted)
    const vtb = document.createElement('div'); vtb.className = 'pr-tb pr-vtb';
    const vtl = document.createElement('span'); vtl.className = 'pr-lbl'; vtl.textContent = 'VELOCITY'; vtb.appendChild(vtl);
    const vin = document.createElement('input'); vin.type = 'number'; vin.min = 1; vin.max = 127; vin.value = pr.vel; vin.className = 'pr-vnum';
    vin.title = 'Velocity for new notes and FIXED; the loud end of ACCENT and the RAMPs';
    vin.onchange = () => { pr.vel = Math.max(1, Math.min(127, Math.round(+vin.value) || 100)); vin.value = pr.vel; };
    vtb.appendChild(vin);
    const vtyp = document.createElement('span'); vtyp.className = 'pr-lbl'; vtyp.textContent = 'TYPE'; vtb.appendChild(vtyp);
    const applyVel = k => {
      const hi = pr.vel, lo = Math.max(1, Math.round(hi * 0.3)), cl = v => Math.max(1, Math.min(127, Math.round(v)));
      const s = (pr.sel.size ? selEvs() : evs.filter(e => e.time < total)).slice().sort((a, b) => a.time - b.time || a.note - b.note);
      if (!s.length) { seqMsg.textContent = 'VELOCITY TYPE: no notes on this clip yet.'; return; }
      const times = [...new Set(s.map(e => e.time))], last = Math.max(1, times.length - 1);
      const want = e => {
        if (k === 'fixed') return hi;
        if (k === 'accent') return Math.round((e.time - rollOff(p)) / TPS) % 4 === 0 ? hi : cl(hi * 0.6);
        if (k === 'human') return cl(e.vel + Math.round((Math.random() * 2 - 1) * 12));
        const f = times.indexOf(e.time) / last;
        return cl(k === 'up' ? lo + (hi - lo) * f : hi - (hi - lo) * f);
      };
      const ch = s.map(e => [e, want(e)]).filter(([e, v]) => v !== e.vel);
      pr.sel.clear();
      if (!ch.length) { renderSeq(); return; }
      rollEdit(p, ch.map(c => c[0]), ch.map(([e, v]) => ({ time: e.time, note: e.note, vel: v, gate: e.gate })));
    };
    [['FIXED', 'fixed'], ['ACCENT', 'accent'], ['HUMANIZE', 'human'], ['RAMP UP', 'up'], ['RAMP DOWN', 'down']].forEach(([t, k]) => {
      const b = document.createElement('button'); b.className = 'pr-btn'; b.textContent = t; b.onclick = () => applyVel(k); vtb.appendChild(b);
    });
    const vh = document.createElement('span'); vh.className = 'pr-vhint'; vh.textContent = pr.sel.size ? pr.sel.size + ' highlighted' : 'nothing highlighted = whole clip'; vtb.appendChild(vh);
    wrap.appendChild(vtb);
    // grid
    const area = document.createElement('div'); area.className = 'pr-area';
    const keys = document.createElement('div'); keys.className = 'pr-keys';
    const grid = document.createElement('div'); grid.className = 'pr-grid';
    grid.style.setProperty('--steps', seqLen);
    const top = pr.lowest + pr.rows - 1;
    for (let n = top; n >= pr.lowest; n--) {
      const k = document.createElement('div'); const black = NOTE_NAMES[n % 12].includes('#');
      k.className = 'pr-key' + (black ? ' black' : '') + (n % 12 === 0 ? ' c' : '');
      k.textContent = n % 12 === 0 || !black ? noteName(n) : '';
      k.onclick = () => previewNotes([n], p, 300);
      keys.appendChild(k);
      const row = document.createElement('div');
      row.className = 'pr-row' + (black ? ' black' : '') + (inScale(n) ? ' scale' : '') + (n % 12 === cs.key ? ' root' : '');
      grid.appendChild(row);
    }
    const H = pr.rows;
    const pct = t => (t / total * 100) + '%';
    evs.forEach(e => {
      if (e.note < pr.lowest || e.note > top || e.time >= total) return;
      const d = document.createElement('div'); d.className = 'pr-note' + (pr.sel.has(e.idx) ? ' sel' : '');
      d.style.left = pct(e.time - rollOff(p) < 0 ? e.time : e.time - rollOff(p)); d.style.width = `calc(${pct(Math.min(e.gate, total - e.time + rollOff(p)))} - 2px)`;
      d.style.top = ((top - e.note) / H * 100) + '%'; d.style.height = (100 / H) + '%';
      d.style.setProperty('--kc', tk.color); d.style.opacity = 0.45 + 0.55 * e.vel / 127;
      d.innerHTML = '<span></span><em></em>';
      d.dataset.idx = e.idx;
      grid.appendChild(d);
    });
    if (pr.pending) grid.classList.add('pending');
    if (pr.sel.size && pr.selBox && pr.selBox.low === pr.lowest) {
      const bx = document.createElement('div'); bx.className = 'pr-box';
      Object.assign(bx.style, { left: pr.selBox.l * 100 + '%', top: pr.selBox.t * 100 + '%', width: (pr.selBox.r - pr.selBox.l) * 100 + '%', height: (pr.selBox.b - pr.selBox.t) * 100 + '%' });
      grid.appendChild(bx);
    }
    // pointer handling on the grid
    const posOf = ev => { const r = grid.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height, r }; };
    // ---- v9y mouse gestures: LEFT add/move, RIGHT delete (menu on a highlight), MIDDLE-drag highlight ----
    const cellAt = ev => { const { x, y } = posOf(ev); return { t: Math.floor(x * total / pr.grid) * pr.grid + rollOff(p), n: Math.min(127, Math.max(0, top - Math.floor(y * H))), x, y }; };
    const dstart = e => (e.time - rollOff(p) < 0 ? e.time : e.time - rollOff(p));
    const mkClip = list => { if (!list.length) return null; const a = list.reduce((m, e) => (e.time < m.time || (e.time === m.time && e.note < m.note)) ? e : m);
      return { notes: list.map(e => ({ dt: e.time - a.time, dn: e.note - a.note, vel: e.vel, gate: e.gate })) }; };
    const notesAt = (c, clip) => clip.notes.map(k => ({ time: c.t + k.dt, note: Math.min(127, Math.max(0, c.n + k.dn)), vel: k.vel, gate: k.gate })).filter(k => k.time >= 0 && k.time < total);
    // v9am: dragging the highlight keeps the grab point - the notes move by how far the finger moved
    const aim = ev => { const c = cellAt(ev), o = pr.pending && pr.pending.off; return o ? { ...c, t: Math.max(0, c.t + o.t), n: Math.min(127, Math.max(0, c.n + o.n)) } : c; };
    const ghosts = [];
    function drawGhost(ev) {
      clearGhost();
      notesAt(aim(ev), pr.pending.clip).forEach(k => {
        if (k.note < pr.lowest || k.note > top) return;
        const g = document.createElement('div'); g.className = 'pr-ghost';
        g.style.left = pct(k.time - rollOff(p) < 0 ? k.time : k.time - rollOff(p)); g.style.width = `calc(${pct(Math.min(k.gate, total - k.time))} - 2px)`;
        g.style.top = ((top - k.note) / H * 100) + '%'; g.style.height = (100 / H) + '%';
        grid.appendChild(g); ghosts.push(g);
      });
    }
    const clearGhost = () => ghosts.splice(0).forEach(g => g.remove());
    grid.addEventListener('pointermove', ev => {
      if (!pr.pending) return;
      if (ev.pointerType !== 'mouse' && !(lp && lp.kind === 'place')) return;     // touch: only while a finger is down placing
      clearGhost();
      drawGhost(ev);
    });
    grid.addEventListener('pointerleave', clearGhost);
    grid.addEventListener('mousedown', ev => { if (ev.button === 1) ev.preventDefault(); });
    const startPending = (mode, clip, src) => { pr.pending = { mode, clip, src }; renderSeq(); };
    let band = null;
    grid.addEventListener('pointermove', ev => {
      if (!band) return;
      const { x, y } = posOf(ev), l = Math.min(band.x0, x), r = Math.max(band.x0, x), t = Math.min(band.y0, y), b = Math.max(band.y0, y);
      Object.assign(band.el.style, { left: l * 100 + '%', top: t * 100 + '%', width: (r - l) * 100 + '%', height: (b - t) * 100 + '%' });
      band.box = { l, r, t, b };
    });
    grid.addEventListener('pointerup', ev => {
      if (!band) return;
      const bd = band; band = null; bd.el.remove();
      pr.sel.clear(); pr.selBox = null;
      if (bd.box && (bd.box.r - bd.box.l > 0.004 || bd.box.b - bd.box.t > 0.004)) {
        const { l, r, t, b } = bd.box;
        evs.forEach(e => { if (e.note < pr.lowest || e.note > top) return;
          const s0 = dstart(e) / total, s1 = (dstart(e) + e.gate) / total, y0 = (top - e.note) / H, y1 = y0 + 1 / H;
          if (s0 < r && s1 > l && y0 < b && y1 > t) pr.sel.add(e.idx); });
        if (pr.sel.size) pr.selBox = { l, r, t, b, low: pr.lowest };
      } else if (bd.touch && pr.clip) openRollMenu({ clientX: bd.cx, clientY: bd.cy }, false);
      renderSeq();
    });
    const closeRollMenu = () => { const m = document.getElementById('roll-menu'); if (m) m.remove(); };
    function openRollMenu(ev, hasSel) {
      closeRollMenu();
      const m = document.createElement('div'); m.className = 'clip-menu'; m.id = 'roll-menu';
      const nSel = pr.sel.size;
      m.innerHTML = `<div class="cm-t">${hasSel ? nSel + ' NOTE' + (nSel === 1 ? '' : 'S') : 'NOTES'}</div>` +
        (hasSel ? '<button data-a="del" class="cm-del">\u2715 DELETE</button><button data-a="copy">\u29c9 COPY</button>' : '') +
        `<button data-a="paste"${pr.clip ? '' : ' disabled'}>\u2398 PASTE${pr.clip ? ` <small>${pr.clip.notes.length} note${pr.clip.notes.length === 1 ? '' : 's'}</small>` : ''}</button>` +
        (hasSel ? '<button data-a="move">\u2725 MOVE</button>' : '');
      document.body.appendChild(m);
      m.style.left = Math.max(6, Math.min(innerWidth - m.offsetWidth - 6, ev.clientX)) + 'px';
      m.style.top = Math.max(6, Math.min(innerHeight - m.offsetHeight - 6, ev.clientY)) + 'px';
      m.querySelectorAll('button').forEach(b => b.onclick = () => {
        const a = b.dataset.a, s = selEvs(); closeRollMenu();
        if (a === 'del') { pr.sel.clear(); pr.selBox = null; if (s.length) rollEdit(p, s, []); }
        else if (a === 'copy') { pr.clip = mkClip(s); seqMsg.textContent = 'Copied ' + s.length + ' note' + (s.length === 1 ? '' : 's') + '. Choose PASTE (right-click or long-press the roll), then click or tap where it goes.'; }
        else if (a === 'paste' && pr.clip) startPending('paste', pr.clip, null);
        else if (a === 'move' && s.length) startPending('move', mkClip(s), s);
      });
      setTimeout(() => document.addEventListener('pointerdown', function h(e2) { if (!e2.target.closest('#roll-menu')) { closeRollMenu(); } document.removeEventListener('pointerdown', h, true); }, true), 0);
    }
    grid.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      if (busy) return;
      if (pr.pending) { pr.pending = null; renderSeq(); return; }
      const noteEl = ev.target.closest('.pr-note');
      const e = noteEl ? evs.find(z => z.idx === +noteEl.dataset.idx) : null;
      const { x, y } = posOf(ev), bx = pr.selBox && pr.selBox.low === pr.lowest ? pr.selBox : null;
      const inBox = bx && x >= bx.l && x <= bx.r && y >= bx.t && y <= bx.b;
      if (pr.sel.size && ((e && pr.sel.has(e.idx)) || inBox)) { openRollMenu(ev, true); return; }
      if (e) { rollEdit(p, [e], []); return; }
      if (pr.clip) openRollMenu(ev, false);
    });
    // ---- v9z touch / pen: tap = normal action, LONG-PRESS (480 ms) = what right-click / middle-drag does ----
    let lp = null, drag = null;
    function fireLong(l) {
      l.fired = true; try { if (navigator.vibrate) navigator.vibrate(25); } catch (e) {}
      if (pr.pending) return;
      const pt = posOf({ clientX: l.x, clientY: l.y }), bx = pr.selBox && pr.selBox.low === pr.lowest ? pr.selBox : null;
      const inBox = !!(bx && pt.x >= bx.l && pt.x <= bx.r && pt.y >= bx.t && pt.y <= bx.b), at = { clientX: l.x, clientY: l.y };
      if (l.noteEl) {
        const e = evs.find(z => z.idx === +l.noteEl.dataset.idx); drag = null; l.noteEl.style.transform = '';
        if (pr.sel.size && ((e && pr.sel.has(e.idx)) || inBox)) openRollMenu(at, true);
        else if (e && pr.tool === 'draw') rollEdit(p, [e], []);
        return;
      }
      if (pr.sel.size && inBox) { openRollMenu(at, true); return; }
      band = { x0: pt.x, y0: pt.y, el: document.createElement('div'), touch: true, cx: l.x, cy: l.y };   // empty spot: drag now to highlight
      band.el.className = 'pr-band'; grid.appendChild(band.el);
    }
    grid.addEventListener('pointermove', ev => {
      if (lp && lp.kind === 'box' && !lp.fired && !pr.pending && Math.hypot(ev.clientX - lp.x, ev.clientY - lp.y) > 16) {   // v9am: drag the highlight = move it
        const list = evs.filter(z => pr.sel.has(z.idx));
        if (list.length) {
          clearTimeout(lp.timer); const clip = mkClip(list);
          const a = list.reduce((m, e) => (e.time < m.time || (e.time === m.time && e.note < m.note)) ? e : m);
          pr.pending = { mode: 'move', clip, src: list, off: { t: a.time - lp.c.t, n: a.note - lp.c.n } };
          lp.kind = 'place'; closeRollMenu(); drawGhost(ev); return;
        }
      }
      if (lp && !lp.fired && Math.hypot(ev.clientX - lp.x, ev.clientY - lp.y) > 16) { lp.moved = true; clearTimeout(lp.timer); }
    });
    grid.addEventListener('pointerup', ev => {
      if (!lp) return;
      const l = lp; lp = null; clearTimeout(l.timer);
      if (l.fired || (l.moved && l.kind !== 'place')) return;
      if (l.kind === 'place' && pr.pending) {
        clearGhost();
        const add = notesAt(aim(ev), pr.pending.clip), pd = pr.pending;
        if (pd.off || add.length) pr.pending = null;
        if (!add.length) { renderSeq(); return; }
        if (pd.off && add.length === pd.src.length && add.every((k, i) => k.time === pd.src[i].time && k.note === pd.src[i].note)) { renderSeq(); return; }   // dropped back where it was
        if (pd.mode === 'move') { pr.sel.clear(); pr.selBox = null; rollEdit(p, pd.src, add); } else rollEdit(p, [], add);
      } else if (l.kind === 'box') {
        openRollMenu({ clientX: ev.clientX, clientY: ev.clientY }, true);
      } else if (l.kind === 'empty' && pr.tool === 'draw') {
        const n = snapPitch(l.c.n); previewNotes([n], p, 200);
        rollEdit(p, [], [{ time: Math.min(l.c.t, total - 1), note: n, vel: pr.vel, gate: pr.len - 10 }]);
      }
    });
    grid.addEventListener('fbpinch', () => { clearTimeout(lp && lp.timer); lp = null; drag = null; if (band) { band.el.remove(); band = null; } clearGhost(); if (pr.pending && pr.pending.off) pr.pending = null; });
    grid.addEventListener('pointercancel', () => { clearGhost(); if (pr.pending && pr.pending.off) pr.pending = null; if (lp) { clearTimeout(lp.timer); lp = null; } });
    grid.addEventListener('pointerdown', ev => {
      if (busy) return;
      if (ev.pointerType !== 'mouse') {
        const noteEl0 = ev.target.closest('.pr-note');
        const pt0 = posOf(ev), bx0 = pr.selBox && pr.selBox.low === pr.lowest ? pr.selBox : null;
        const inBox0 = !!(pr.sel.size && bx0 && pt0.x >= bx0.l && pt0.x <= bx0.r && pt0.y >= bx0.t && pt0.y <= bx0.b);
        lp = { x: ev.clientX, y: ev.clientY, c: cellAt(ev), noteEl: noteEl0, fired: false, moved: false,
               kind: pr.pending ? 'place' : (pr.tool === 'select' && !noteEl0 && inBox0 ? 'box' : (noteEl0 ? 'note' : 'empty')) };
        try { grid.setPointerCapture(ev.pointerId); } catch (e) {}
        if (pr.pending) { drawGhost(ev); return; }                                        // placing: drag to aim, lift to drop
        if (pr.tool === 'draw' || pr.tool === 'select') lp.timer = setTimeout(() => fireLong(lp), 480);
        if (lp.kind === 'box') return;                                                  // SELECT tool, finger on the highlight: opens the menu on lift
        if (pr.tool === 'select' && !noteEl0 && !inBox0) {                                // SELECT tool: drag on empty = highlight box straight away
          clearTimeout(lp.timer); lp = null;
          band = { x0: pt0.x, y0: pt0.y, el: document.createElement('div'), touch: true, cx: ev.clientX, cy: ev.clientY };
          band.el.className = 'pr-band'; grid.appendChild(band.el); return;
        }
      }
      if (ev.pointerType === 'mouse' && ev.button === 2) return;                       // right button: handled by contextmenu
      if (ev.pointerType === 'mouse' && ev.button === 1) {                             // middle button: start a highlight box
        ev.preventDefault(); closeRollMenu();
        const { x, y } = posOf(ev); band = { x0: x, y0: y, el: document.createElement('div') }; band.el.className = 'pr-band';
        grid.appendChild(band.el); grid.setPointerCapture(ev.pointerId); return;
      }
      if (pr.pending && ev.pointerType === 'mouse') {                                  // MOVE / PASTE waiting for a left-click
        const add = notesAt(cellAt(ev), pr.pending.clip); if (!add.length) return;
        const pd = pr.pending;
        pr.pending = null;                                                             // one paste / move per click
        if (pd.mode === 'move') { pr.sel.clear(); pr.selBox = null; rollEdit(p, pd.src, add); }
        else rollEdit(p, [], add);
        return;
      }
      const noteEl = ev.target.closest('.pr-note');
      const { x, y } = posOf(ev);
      if (noteEl) {
        const e = evs.find(z => z.idx === +noteEl.dataset.idx);
        if (pr.tool === 'erase') { rollEdit(p, [e], []); return; }
        if (pr.tool === 'select') { pr.sel.has(e.idx) ? pr.sel.delete(e.idx) : pr.sel.add(e.idx); noteEl.classList.toggle('sel'); return; }
        const edge = ev.target.tagName === 'EM';
        drag = { e, el: noteEl, edge, x0: x, y0: y, dt: 0, dn: 0, dg: 0 };
        grid.setPointerCapture(ev.pointerId);
        previewNotes([e.note], p, 200);
        return;
      }
      if (pr.tool !== 'draw') { pr.sel.clear(); renderSeq(); return; }
      if (lp) return;                                                                  // touch: the tap draws on release
      const t = Math.floor(x * total / pr.grid) * pr.grid + rollOff(p);
      const n = snapPitch(top - Math.floor(y * H));
      previewNotes([n], p, 200);
      rollEdit(p, [], [{ time: Math.min(t, total - 1), note: n, vel: pr.vel, gate: pr.len - 10 }]);
    });
    grid.addEventListener('pointermove', ev => {
      if (!drag) return;
      const { x, y } = posOf(ev);
      if (drag.edge) {
        drag.dg = Math.round((x - drag.x0) * total / pr.grid) * pr.grid;
        drag.el.style.width = `calc(${pct(Math.max(pr.grid / 2, drag.e.gate + drag.dg))} - 2px)`;
      } else {
        drag.dt = Math.round((x - drag.x0) * total / pr.grid) * pr.grid;
        drag.dn = -Math.round((y - drag.y0) * H);
        drag.el.style.transform = `translate(${drag.dt / total * 100 * drag.el.parentElement.clientWidth / 100}px, ${-drag.dn * drag.el.parentElement.clientHeight / H}px)`;
      }
    });
    grid.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.dt && !d.dn && !d.dg) return;
      const e = d.e;
      rollEdit(p, [e], [{ time: Math.min(total - 1, Math.max(0, e.time + d.dt)), note: snapPitch(Math.min(127, Math.max(0, e.note + d.dn))), vel: e.vel, gate: Math.max(pr.grid / 2, e.gate + d.dg) }]);
    });
    const pl = document.createElement('div'); pl.className = 'pr-playline'; pl.style.display = 'none'; grid.appendChild(pl);
    area.append(keys, grid);
    // beat ruler
    const ruler = document.createElement('div'); ruler.className = 'pr-ruler';
    ruler.style.gridTemplateColumns = `repeat(${seqLen}, 1fr)`;
    for (let s = 0; s < seqLen; s++) { const c = document.createElement('span'); c.textContent = s % 4 === 0 ? (s / 4 + 1) : ''; ruler.appendChild(c); }
    // v9an: pinch / ctrl+wheel zoom - the roll sits in a scroller; zooming in widens the inner block (ruler, notes, velocity stay lined up)
    const scr = document.createElement('div'); scr.className = 'pr-scr';
    const inner = document.createElement('div'); inner.className = 'pr-inner'; inner.style.width = `calc(46px + (100% - 46px) * ${pr.zx})`;
    inner.append(ruler, area);
    // velocity lane
    const vl = document.createElement('div'); vl.className = 'pr-vel';
    evs.forEach(e => {
      if (e.time >= total) return;
      const b = document.createElement('div'); b.className = 'pr-vbar' + (pr.sel.has(e.idx) ? ' sel' : '');
      b.style.left = pct(Math.max(0, e.time - rollOff(p))); b.style.height = (e.vel / 127 * 100) + '%';
      b.style.setProperty('--kc', tk.color);
      b.title = 'velocity ' + e.vel;
      let vd = null;
      b.addEventListener('pointerdown', ev => { vd = { r: vl.getBoundingClientRect() }; b.setPointerCapture(ev.pointerId); });
      b.addEventListener('pointermove', ev => { if (!vd) return; const v = Math.round(Math.min(127, Math.max(1, (1 - (ev.clientY - vd.r.top) / vd.r.height) * 127))); b.style.height = (v / 127 * 100) + '%'; vd.v = v; });
      b.addEventListener('pointerup', () => { if (vd && vd.v && vd.v !== e.vel) rollEdit(p, [e], [{ time: e.time, note: e.note, vel: vd.v, gate: e.gate }]); vd = null; });
      vl.appendChild(b);
    });
    const vlab = document.createElement('div'); vlab.className = 'pr-vlab'; vlab.textContent = 'VELOCITY';
    vl.appendChild(vlab);
    inner.appendChild(vl);
    // v9av: SUSTAIN lane. The SEQTRAK stores a CC 64 in a clip but ignores it on playback (tested 29 Nov on the unit), so the
    // pedal is applied as note length: drag along the lane where the pedal is down, and every note that STARTS inside the
    // drag is stretched to where the pedal comes up (notes already longer are left alone). Snaps to GRID; UNDO puts it back.
    const sl = document.createElement('div'); sl.className = 'pr-sus';
    const slab = document.createElement('div'); slab.className = 'pr-vlab'; slab.textContent = 'SUSTAIN - drag where the pedal is down'; sl.appendChild(slab);
    const span = document.createElement('div'); span.className = 'pr-sspan'; span.style.display = 'none'; sl.appendChild(span);
    let sd = null;
    const tAt = ev => { const r = sl.getBoundingClientRect(); return Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * total; };
    const susSnap = t => Math.max(0, Math.min(total, Math.round(t / pr.grid) * pr.grid));
    const drawSpan = () => { const a = Math.min(sd.a, sd.b), b = Math.max(sd.a, sd.b); span.style.display = ''; span.style.left = pct(a); span.style.width = pct(Math.max(b - a, 1)); };
    sl.addEventListener('pointerdown', ev => { if (busy || ev.button > 0) return; ev.preventDefault(); try { sl.setPointerCapture(ev.pointerId); } catch (x) {} sd = { a: susSnap(tAt(ev)), id: ev.pointerId }; sd.b = sd.a; drawSpan(); });
    sl.addEventListener('pointermove', ev => { if (!sd || ev.pointerId !== sd.id) return; sd.b = susSnap(tAt(ev)); drawSpan(); });
    const susEnd = ev => {
      if (!sd || ev.pointerId !== sd.id) return;
      const a = Math.min(sd.a, sd.b) + rollOff(p), b = Math.max(sd.a, sd.b) + rollOff(p); sd = null;
      if (b - a < pr.grid) { span.style.display = 'none'; seqMsg.textContent = 'SUSTAIN: drag along the lane - from where the pedal goes down to where it comes up.'; return; }
      const hit = evs.filter(e => e.time >= a && e.time < b && b - e.time > e.gate);
      if (!hit.length) { span.style.display = 'none'; seqMsg.textContent = 'SUSTAIN: no notes start inside that stretch (or they already ring that long).'; return; }
      seqMsg.textContent = 'SUSTAIN: stretching ' + hit.length + ' note' + (hit.length > 1 ? 's' : '') + ' to the pedal-up point...';
      rollEdit(p, hit, hit.map(e => ({ time: e.time, note: e.note, vel: e.vel, gate: Math.min(16383, Math.round(b - e.time)) })));
    };
    sl.addEventListener('pointerup', susEnd); sl.addEventListener('pointercancel', susEnd);
    inner.appendChild(sl);
    scr.appendChild(inner); wrap.appendChild(scr);
    scr.addEventListener('wheel', ev => { ev.preventDefault(); if (ev.ctrlKey) setZoomX(pr.zx * (ev.deltaY < 0 ? 1.25 : 0.8), ev.clientX); else if (ev.shiftKey) scr.scrollLeft += ev.deltaY; else { const lo = Math.max(0, Math.min(127 - pr.rows, pr.lowest + (ev.deltaY < 0 ? 2 : -2))); if (lo !== pr.lowest) { pr.lowest = lo; const sl = scr.scrollLeft; renderSeq(); const ns = seqBody.querySelector('.pr-scr'); if (ns) ns.scrollLeft = sl; } } }, { passive: false });
    seqBody.appendChild(wrap);
    // start scrolled so the notes are in view
    if (evs.length && !pr.autoScrolled) {
      pr.autoScrolled = true;
      const lo = Math.min(...evs.map(e => e.note)), hi = Math.max(...evs.map(e => e.note));
      if (lo < pr.lowest || hi > top) { pr.lowest = Math.max(0, Math.min(127 - pr.rows, lo - 4)); renderSeq(); }
    }
  }

  // ---- patterns, length, transport ----
  document.querySelectorAll('.pattern-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      launchClip(seqTrack, parseInt(btn.dataset.pattern));        // this track's pattern (the clip grid is on MAIN MIX)
    });
  });
  document.querySelectorAll('.len-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const n = parseInt(btn.dataset.len);
      seqLen = n;
      document.querySelectorAll('.len-btn').forEach(b => b.classList.toggle('active', b === btn));
      renderSeq();
      // set this track's current pattern length on the unit (30 5p 16+2n, 2 bytes)
      MIDIManager.send(SEQTRAK.buildParamData(SEQTRAK.PATTERN_STEPS(seqTrack, patSel[seqTrack]), [(n >> 7) & 0x7F, n & 0x7F]));
      readSteps();
    });
  });
  const recBtn = document.getElementById('seq-rec');
  // v9q: step light fallback. The XL bridge does not pass the SEQTRAK's clock on, so while playing with no ticks arriving
  // the light runs from the tempo (BPM box) counted from Play. Real ticks win whenever they arrive.
  let freeT = null;
  function startFree() {
    if (freeT) return;
    try { MIDIManager.send(new Uint8Array([0xF0, 0x43, 0x30, 0x7F, 0x1C, 0x0C, 0x30, 0x40, 0x76, 0xF7])); } catch (e) {}   // refresh the BPM box
    freeT = setInterval(() => {
      if (!playing || !playT0) return;
      const now = performance.now();
      if (lastTickAt && now - lastTickAt < 450) return;
      const bi = document.getElementById('seq-bpm-input');
      const ms = 15000 / Math.max(20, Math.min(300, parseInt(bi && bi.value, 10) || 130));
      const step = Math.floor((now - playT0) / ms);
      if (step !== playStep) { playStep = step; if (launchVisible()) paintPlayhead(); }
    }, 20);
  }
  function stopFree() { clearInterval(freeT); freeT = null; }
  function setPlaying(v) {
    if (v && !playing) playT0 = performance.now();
    if (!v) { playT0 = 0; lastTickAt = 0; }
    playing = v;
    if (v) startFree(); else stopFree();
    { const lg = document.getElementById('launch-grid'); if (lg) lg.classList.toggle('is-playing', v); }
    document.querySelectorAll('.seq-play, #seq-play').forEach(b => b.classList.toggle('on', v));
    if (!v && recOn) { recOn = false; recBtn.classList.remove('on'); }
    if (!v) playStep = -1;
    paintPlayhead();
  }
  document.getElementById('seq-play').addEventListener('click', () => { MIDIManager.send(new Uint8Array([0xFA])); playStep = 0; clkCount = 0; setPlaying(true); });
  document.getElementById('seq-stop').addEventListener('click', () => { MIDIManager.send(new Uint8Array([0xFC])); setPlaying(false); });
  recBtn.addEventListener('click', () => {
    if (!playing) { seqMsg.textContent = 'REC only works while playing - press play first (the SEQTRAK ignores it when stopped).'; return; }
    recOn = !recOn;
    recBtn.classList.toggle('on', recOn);
    sendDef(SEQTRAK.RECORDING, recOn ? 1 : 0);                                      // verified 01 10 21 (writable while playing)
  });
  // TAP tempo: tap the TAP button in time; average of the last 6 taps, resets after 2 s idle
  (function(){
    const tb = document.getElementById('seq-bpm-tap'); if (!tb) return;
    let taps = [];
    tb.addEventListener('click', () => {
      const now = performance.now();
      if (taps.length && now - taps[taps.length-1] > 2000) taps = [];
      taps.push(now); if (taps.length > 7) taps.shift();
      if (taps.length < 2) { tb.textContent = 'TAP'; return; }
      const bpm = Math.max(20, Math.min(300, Math.round(60000 / ((taps[taps.length-1] - taps[0]) / (taps.length-1)))));
      const bi = document.getElementById('seq-bpm-input'); bi.value = bpm;
      MIDIManager.send(SEQTRAK.buildParamData([0x30, 0x40, 0x76], [(bpm >> 7) & 0x7F, bpm & 0x7F]));
      tb.textContent = 'TAP ' + bpm;
    });
  })();
  document.getElementById('seq-bpm-input').addEventListener('change', e => {
    const bpm = Math.max(5, Math.min(300, parseInt(e.target.value) || 120));
    MIDIManager.send(SEQTRAK.buildParamData([0x30, 0x40, 0x76], [(bpm >> 7) & 0x7F, bpm & 0x7F]));   // 02-sysex-format example
  });
  // v9ax: SWING = project swing 30 40 7C, 2 bytes (14-bit), centred on 128: -58..+58 is sent as 70..186 (seqtrak-docs, verified on hardware)
  function sendSwing(v) {
    v = Math.max(-58, Math.min(58, Math.round(v) || 0));
    const raw = v + 128;
    MIDIManager.send(SEQTRAK.buildParamData([0x30, 0x40, 0x7C], [(raw >> 7) & 0x7F, raw & 0x7F]));
    return v;
  }
  // v9ay: as a knob (bipolar, centre 0); the knob holds the raw 70..186 value
  const swingKnob = Knob.create({ min: 70, max: 186, def: 128, bipolar: true, centre: 128, size: 'sm', label: 'SWING', color: 'var(--fb-blue)',
    fmt: v => { const s = v - 128; return s > 0 ? '+' + s : String(s); }, onChange: v => sendSwing(v - 128) });
  document.getElementById('seq-swing').appendChild(swingKnob);
  const launchVisible = () => !document.getElementById('page-launch').classList.contains('hidden');
  trackSelHooks.push(p => {
    seqTrack = p; buildSeqChips();
    if (typeof paintLaunchSel === 'function') paintLaunchSel();
    if (launchVisible() && MIDIManager.isConnected()) loadTrack(); else renderSeq();
  });
  seqTrack = selTrack;
  buildSeqChips();
  renderSeq();

  // ======================================================
  // LAUNCH PAGE — clip launch: each track's 6 patterns, scenes = a column on every track
  // Pattern Select 30 5p 0F (verified); Pattern Select Mode 30 40 79 = 1 so patterns 3-6
  // are reachable (verified - in mode 0 writes to 3-6 silently land on 2). Read back after
  // every switch, as the docs advise.
  // ======================================================
  const launchGrid = document.getElementById('launch-grid');
  const muted = new Array(11).fill(false);
  let soloPart = -1;
  function setMute(p, on) {
    MIDIManager.sendCC(p, 23, on ? 127 : 0);
    showMute(p, on);
  }
  function showMute(p, on) {                         // v9o: also used when a mute arrives from outside (e.g. a Launchkey)
    muted[p] = on;
    document.querySelectorAll(`#launch-grid .lr-clip[data-track="${p}"]`).forEach(el => el.classList.toggle('muted-col', on));
    const hd = document.querySelectorAll('#launch-grid .cg-head > div')[p]; if (hd) hd.classList.toggle('muted-col', on);
    const sm = stripsEl.querySelector(`.strip[data-track="${p}"] .strip-m`); if (sm) sm.classList.toggle('on', on);
    document.querySelectorAll(`.lr-m[data-track="${p}"]`).forEach(lm => lm.classList.toggle('on', on));
  }
  function setSolo(p) {
    soloPart = soloPart === p ? -1 : p;
    MIDIManager.sendCC(p, 24, soloPart < 0 ? 0 : soloPart + 1);
    document.querySelectorAll('.lr-s').forEach(b => b.classList.toggle('on', +b.dataset.track === soloPart));
    stripsEl.querySelectorAll('.strip-s').forEach((b, i) => b.classList.toggle('on', i === soloPart));
  }
  // tracks across the top (they are also the track selector for the sequencer underneath), 6 scenes down:
  // scene n = every track on its pattern n
  const sceneOn = n => patSel.every(v => v === n);
  function paintScenes() { launchGrid.querySelectorAll('.lg-scene').forEach(b => b.classList.toggle('on', sceneOn(+b.dataset.scene))); }
  const seqTracksEl = document.getElementById('seq-tracks');
  function paintLaunchSel() { seqTracksEl.querySelectorAll('.lg-track').forEach(c => c.classList.toggle('sel', +c.dataset.track === selTrack)); }
  // the track picker above the sequencer: type + sound name, mute / solo
  function renderTrackSel() {
    seqTracksEl.innerHTML = '';
    SEQTRAK.TRACKS.forEach((tk, p) => {
      const c = document.createElement('div');
      c.className = 'lg-track' + (p === selTrack ? ' sel' : ''); c.dataset.track = p; c.style.setProperty('--kc', tk.color);
      c.innerHTML = `<button class="lg-name"><b>${trackShort(p)}</b><em>${typeName(p)}</em><small>${soundNames[p] || '—'}</small></button>` +
        `<div class="lg-ms"><button class="lr-m${muted[p] ? ' on' : ''}" data-track="${p}">M</button><button class="lr-s${soloPart === p ? ' on' : ''}" data-track="${p}">S</button></div>`;
      c.querySelector('.lg-name').onclick = () => selectTrack(p);
      c.querySelector('.lr-m').onclick = () => setMute(p, !muted[p]);
      c.querySelector('.lr-s').onclick = () => setSolo(p);
      seqTracksEl.appendChild(c);
    });
  }
  // the clips, under the mixer: one column per strip (they line up), scene buttons under MAIN
  // v9v: double-tap a clip or a scene button = launch it AND start playing if the unit is stopped
  const tapAt = {};   // v9ak: kept outside the buttons - the grid redraws when a clip press changes track, which lost the first tap
  function dblTap(el) { const k = el.dataset ? el.dataset.track + ':' + el.dataset.pat : 'x', t = Date.now(), is = tapAt[k] && t - tapAt[k] < 400; tapAt[k] = is ? 0 : t; return !!is; }
  function playIfStopped() { if (playing) return; setTimeout(() => { if (playing) return; MIDIManager.send(new Uint8Array([0xFA])); playStep = 0; clkCount = 0; setPlaying(true); }, 80); }
  function renderClips() {
    launchGrid.innerHTML = '';
    const hd = document.createElement('div'); hd.className = 'cg-head';          // v9aw: track heads, shown in full screen
    SEQTRAK.TRACKS.forEach((tk, p) => { const h = document.createElement('div'); h.innerHTML = `<b>${trackShort(p)}</b><small>${soundNames[p] || ''}</small>`; h.title = soundNames[p] || ''; h.style.setProperty('--kc', tk.color); if (muted[p]) h.classList.add('muted-col'); hd.appendChild(h); });
    const hpad = document.createElement('div'); hpad.className = 'cg-head-pad'; hd.appendChild(hpad);
    launchGrid.appendChild(hd);
    for (let n = 0; n < 6; n++) {
      const r = document.createElement('div'); r.className = 'cg-row';
      SEQTRAK.TRACKS.forEach((tk, p) => {
        const c = document.createElement('button');
        c.className = 'lr-clip' + (patSel[p] === n ? ' on' : '') + (clipHas[p][n] === true ? ' has' : clipHas[p][n] === false ? ' empty' : '');
        c.dataset.track = p; c.dataset.pat = n; c.style.setProperty('--kc', tk.color); if (muted[p]) c.classList.add('muted-col');
        c.innerHTML = `<span>${n + 1}</span>`;
        clipDrag(c, p);
        c.addEventListener('auxclick', e => { if (e.button !== 1) return; e.preventDefault(); setMute(p, !muted[p]); });   // v9aw: middle-click = mute (PC)
        c.onclick = () => { if (c._drag) { c._drag = false; return; } if (c._held) { c._held = false; return; } launchClip(p, n); if (dblTap(c)) { if (clipHas[p][n] !== true) { madeClips.add(p + ':' + n); saveMade(); clipHas[p][n] = true; paintHas(); } else playIfStopped(); } };   // v9al: double-tap on an empty clip only creates it
        holdMenu(c, p, n);
        r.appendChild(c);
      });
      const sb = document.createElement('button'); sb.className = 'lg-scene' + (sceneOn(n) ? ' on' : ''); sb.dataset.scene = n;
      sb.innerHTML = `▶ <b>${n + 1}</b>`; sb.title = 'Scene ' + (n + 1) + ': every track to its pattern ' + (n + 1);
      sb.onclick = () => { launchScene(n); playIfStopped(); };
      r.appendChild(sb);
      launchGrid.appendChild(r);
    }
    const sr = document.createElement('div'); sr.className = 'cg-scan';
    sr.innerHTML = '<button class="cg-scan-btn" id="clip-stopall" style="background:#c03030;color:#fff">&#9632; STOP ALL</button> <button class="cg-scan-btn" id="clip-scan">SCAN CLIPS</button> <button class="cg-scan-btn" id="clip-clearmade" title="Forget the clips you made with NEW">CLEAR MADE</button><span id="clip-scan-msg"></span><button class="cg-scan-btn cg-full" id="clip-fullscreen" title="Full-screen launcher">' + (launchGrid.classList.contains('cg-maximised') ? '&#x2715;' : '&#x26F6;') + '</button>';
    launchGrid.appendChild(sr);
    document.getElementById('clip-stopall').onclick = () => { MIDIManager.send(new Uint8Array([0xFC])); setPlaying(false); const m = document.getElementById('clip-scan-msg'); if (m) m.textContent = ' Stopped.'; };
    document.getElementById('clip-clearmade').onclick = () => { madeClips.clear(); saveMade(); for (let p = 0; p < 11; p++) for (let n = 0; n < 6; n++) if (clipHas[p][n] === true) clipHas[p][n] = null; renderClips(); const m = document.getElementById('clip-scan-msg'); if (m) m.textContent = ' Cleared - press SCAN CLIPS to re-read.'; };
    sr.querySelector('#clip-scan').onclick = () => scanClips();
    sr.querySelector('#clip-fullscreen').onclick = () => { const on = launchGrid.classList.toggle('cg-maximised'); sr.querySelector('#clip-fullscreen').innerHTML = on ? '&#x2715;' : '&#x26F6;'; };
    paintScanMsg();
    if (!scanAuto && MIDIManager.isConnected()) { scanAuto = true; setTimeout(() => { if (!playing && !busy) scanClips(); }, 6000); }
  }
  // ---- v9p: hold a clip (or right-click) for COPY / PASTE / NEW (EMPTY) / DELETE ----
  // copy / paste use the unit's own pattern clipboard (77 01 20 / 77 01 21, part + pattern; from the official app,
  // not yet tried on hardware); delete is 01 1p 37 = pattern slot (verified).
  let clipBoard = null, clipMenuEl = null;
  function closeClipMenu() { if (clipMenuEl) { clipMenuEl.remove(); clipMenuEl = null; } }
  document.addEventListener('pointerdown', e => { if (clipMenuEl && !clipMenuEl.contains(e.target)) closeClipMenu(); }, true);
  // v9x: the clip menu (right-click or hold) has PIANO ROLL and STEP SEQUENCER: opens that clip in the sequencer.
  // The unit only lets a pattern be read while it is selected, so the clip is selected on its track right away.
  function gotoRoll(p, n, mode) {
    if (!MIDIManager.isConnected()) { clipMsg('Connect the SEQTRAK first.'); return; }
    ensureMode(); sendSelects([[p, n]]); patSel[p] = n; paintClips(p);
    seqMode = mode === 'roll' ? 'roll' : (usesRoll(p) && seqMode === 'poly' ? 'poly' : 'mono');
    document.querySelectorAll('.seq-mode').forEach(x => x.classList.toggle('active', x.dataset.mode === seqMode));
    selectTrack(p);
    setTimeout(() => document.querySelector('.tab[data-page="launch"]').click(), 160);
  }
  function holdMenu(c, p, n) {
    let t = null;
    c.addEventListener('pointerdown', e => { if (e.button) return; c._held = false; t = setTimeout(() => { if (c._drag) return; c._held = true; openClipMenu(c, p, n); }, 480); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => c.addEventListener(ev, () => clearTimeout(t)));
    c.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(t); openClipMenu(c, p, n); });
  }
  // v9aw: drag on a clip = that track's volume (up/down) or pan (left/right) - from swazi-71. A tap, double-tap and hold work as before.
  function clipDrag(c, p) {
    c.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      c._drag = false;
      const f = volFaders[p], d = SEQTRAK.P.volume(p), pd = SEQTRAK.P.pan(p), k = panKnobs[p];
      if (!f || !k) return;
      const sx = e.clientX, sy = e.clientY, sv = f.getValue(), sp = k.getValue();
      let axis = null, captured = false;
      const mv = ev => {
        const dx = ev.clientX - sx, dy = sy - ev.clientY;
        if (!c._drag && Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
        if (!axis) axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (!captured) { captured = true; try { c.setPointerCapture(ev.pointerId); } catch (x) {} }
        c._drag = true;
        if (axis === 'y') { f.setValue(sv + dy / 150 * ((d.max ?? 127) - (d.min ?? 0))); sendDef(d, f.getValue()); }
        else { k.setValue(sp + dx / 150 * ((pd.max ?? 127) - (pd.min ?? 0))); sendDef(pd, k.getValue()); }
      };
      const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  const kindOf = p => isDrumPart(p) ? 'drum' : 'notes';
  function clipMsg(t) { scanMsg = t; paintScanMsg(); }
  function afterClipChange(p, n) {
    if (patSel[p] === n) { steps[p].fill(null); rollEvents[p] = null; if (p === seqTrack && launchVisible()) loadTrack(); }
    paintHas();
  }
  function openClipMenu(c, p, n) {
    closeClipMenu();
    const m = document.createElement('div'); m.className = 'clip-menu';
    const canPaste = clipBoard && kindOf(clipBoard.p) === kindOf(p) && !(clipBoard.p === p && clipBoard.n === n);
    m.innerHTML = `<div class="cm-t">CLIP ${n + 1} \u00b7 ${trackShort(p)}</div>
      <button data-a="roll"${usesRoll(p) ? '' : ' disabled'}>\u266a PIANO ROLL</button>
      <button data-a="step">\u25a6 STEP SEQUENCER</button>
      <div class="cm-len"><span>LENGTH</span><button data-len="16" title="1 bar = 16 steps">1</button><button data-len="32" title="2 bars = 32 steps">2</button><button data-len="64" title="4 bars = 64 steps">4</button><button data-len="128" title="8 bars = 128 steps">8</button><span>BARS</span></div>
      <button data-a="copy">\u29c9 COPY</button>
      <button data-a="paste"${canPaste ? '' : ' disabled'}>\u2398 PASTE${clipBoard ? ` <small>from ${trackShort(clipBoard.p)} \u00b7 ${clipBoard.n + 1}</small>` : ''}</button>
      <button data-a="new">\uff0b NEW (EMPTY)</button>
      <button data-a="retro"${retroOn() ? '' : ' disabled'}>\u23ee RETRO <small>${retroOn() ? 'last played' : 'off - Settings'}</small></button>
      <button data-a="del" class="cm-del">\u2715 DELETE</button>`;
    document.body.appendChild(m);
    const r = c.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(6, Math.min(innerWidth - mw - 6, r.left + r.width / 2 - mw / 2)) + 'px';
    m.style.top = (r.bottom + mh + 6 < innerHeight ? r.bottom + 4 : Math.max(6, r.top - mh - 4)) + 'px';
    clipMenuEl = m;
    m.querySelectorAll('button').forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      if (!MIDIManager.isConnected()) { clipMsg('Connect the SEQTRAK first.'); closeClipMenu(); return; }
      if (a === 'roll' || a === 'step') { closeClipMenu(); gotoRoll(p, n, a); return; }
      ensureMode();
      if (b.dataset.len) {                                   // v9q: set this clip's length (16 steps = 1 bar)
        const L = +b.dataset.len;
        MIDIManager.send(SEQTRAK.buildParamData(SEQTRAK.PATTERN_STEPS(p, n), [(L >> 7) & 0x7F, L & 0x7F]));
        clipMsg(`${trackShort(p)} clip ${n + 1} is now ${L / 16} bar${L > 16 ? 's' : ''} (${L} steps).`);
        if (p === seqTrack && patSel[p] === n) { seqLen = L; document.querySelectorAll('.len-btn').forEach(x => x.classList.toggle('active', +x.dataset.len === L)); renderSeq(); readSteps(); }
        closeClipMenu(); return;
      }
      if (a === 'retro') { closeClipMenu(); await retroWrite(p, n); return; }
      if (a === 'copy') {
        MIDIManager.send(SEQTRAK.buildParamData([0x77, 0x01, 0x20], [p, n]));
        clipBoard = { p, n }; clipMsg(`Copied ${trackShort(p)} clip ${n + 1}. Hold another clip to paste.`);
      } else if (a === 'paste') {
        if (!canPaste) return;
        MIDIManager.send(SEQTRAK.buildParamData([0x77, 0x01, 0x21], [p, n]));
        madeClips.add(p + ':' + n); saveMade(); clipHas[p][n] = true;
        clipMsg(`Pasted into ${trackShort(p)} clip ${n + 1}.`);
        await sleep(300); afterClipChange(p, n);
      } else if (a === 'new' || a === 'del') {
        MIDIManager.send(SEQTRAK.buildParam([0x01, 0x10 | p, 0x37], n));
        if (a === 'new') { madeClips.add(p + ':' + n); clipHas[p][n] = true; } else { madeClips.delete(p + ':' + n); clipHas[p][n] = false; }
        saveMade();
        clipMsg(a === 'new' ? `${trackShort(p)} clip ${n + 1} created and selected.` : `Deleted ${trackShort(p)} clip ${n + 1}.`);
        await sleep(200); afterClipChange(p, n);
        if (a === 'new') launchClip(p, n);
      }
      closeClipMenu();
    });
  }
  // v9n: which clips hold notes (filled like the MPC's clip view, empty ones dimmed). The SEQTRAK only lets a
  // pattern be read while it is the selected one, so the scan steps every track through its six patterns and
  // puts the selection back - only while stopped, or you would hear it.
  const clipHas = Array.from({ length: 11 }, () => new Array(6).fill(null));
  // v9ai: a clip made with NEW (or pasted into) counts as created and is drawn highlighted whether or not it holds notes yet
  const madeClips = new Set(); try { JSON.parse(localStorage.getItem('fbMadeClips') || '[]').forEach(k => madeClips.add(k)); } catch (e) {}
  madeClips.forEach(k => { const [mp, mn] = k.split(':').map(Number); if (clipHas[mp] && mn < 6) clipHas[mp][mn] = true; });
  const saveMade = () => { try { localStorage.setItem('fbMadeClips', JSON.stringify([...madeClips])); } catch (e) {} };
  // v9aw: project name in the top bar; double-tap it to rename the project on the unit (code from swazi-71; never renames by itself)
  let curProject = null;
  function resetForProject() {
    for (let p = 0; p < 11; p++) for (let n = 0; n < 6; n++) clipHas[p][n] = null;
    madeClips.clear(); saveMade();
    patSel.fill(0); renderClips(); paintHas();
    requestDefs(SEQTRAK.TRACKS.flatMap((tk, p) => [SEQTRAK.P.volume(p), SEQTRAK.P.pan(p)]));
    (async () => { for (let p = 0; p < 11; p++) { await readSoundNo(p); await fetchName(p); paintEdited(p); } })();
    scanAuto = false; setTimeout(() => { if (!playing && !busy) scanClips(); }, 600);
  }
  function renameProjectSlot(slot, name) {
    const text = String(name).replace(/[^\x20-\x7E]/g, '').slice(0, 77);
    const chars = []; for (let i = 0; i < 77; i++) chars.push(i < text.length ? text.charCodeAt(i) : 0);
    const packed = [];
    for (let g = 0; g < 11; g++) { let msb = 0; const grp = []; for (let i = 0; i < 7; i++) { const ch = chars[g * 7 + i]; msb |= ((ch >> 7) & 1) << i; grp.push(ch & 0x7F); } packed.push(msb, ...grp); }
    const body = [0x0C, 0x10, 0x00, 0x04, 0x00, (slot - 1) & 7, ...packed, ...new Array(12).fill(0)];
    const cs = (128 - (body.reduce((a, b) => a + b, 0) % 128)) % 128;
    return MIDIManager.send([0xF0, 0x43, 0x00, 0x7F, 0x1C, 0x00, 0x6A, ...body, cs, 0xF7]);
  }
  document.getElementById('project-name')?.addEventListener('dblclick', () => {
    if (curProject === null || !MIDIManager.isConnected()) { alert('Connect the SEQTRAK first.'); return; }
    const cur = document.getElementById('project-name').textContent;
    const name = prompt('Rename project ' + (curProject + 1) + ' on the SEQTRAK:', cur);
    if (name === null || !name.trim()) return;
    renameProjectSlot(curProject + 1, name.trim());
    document.getElementById('project-name').textContent = name.trim().slice(0, 77);
    setTimeout(() => MIDIManager.send(SEQTRAK.buildRequest([0x01, 0x10, 0x16])), 1500);
  });
  function setHas(p, n, v) { clipHas[p][n] = (v || madeClips.has(p + ':' + n)) ? true : v; }
  let scanning = false, scanAuto = false, scanMsg = '';
  function paintScanMsg() { const m = document.getElementById('clip-scan-msg'); if (m) m.textContent = scanMsg; }
  // v9ai: a note played on the unit makes its clip show as filled (checked once the playing pauses)
  const noteT = {};
  window.__fbNoteSeen = p => {
    if (p > 10 || scanning || clipHas[p][patSel[p]] === true || !MIDIManager.isConnected()) return;
    clearTimeout(noteT[p]);
    noteT[p] = setTimeout(async () => { if (scanning || busy) return; const n = patSel[p]; if (await clipHasNotes(p)) { setHas(p, n, true); paintHas(); saveCache(); } }, 1500);
  };
  // v9aj: RETROSPECTIVE RECORD (Settings). While playing, notes played on the unit are kept for the last 8 bars; a clip's
  // menu then has RETRO, which writes them into that clip. Time comes from the unit's clock (20 ticks per clock pulse).
  const retroOn = () => { try { return localStorage.getItem('fbRetro') === '1'; } catch (e) { return false; } };
  const retroBuf = {};                                   // per track AND clip: 'p:pat' -> notes
  let retroClk = 0;
  window.__fbRetroClock = n => { retroClk += n; };
  window.__fbRetro = (p, note, vel, on) => {
    if (p > 10 || !playing || !retroOn()) return;
    const t = retroClk * 20, k = p + ':' + patSel[p], b = retroBuf[k] || (retroBuf[k] = []);
    if (on) { b.push({ time: t, note, vel, gate: 0, open: true }); while (b.length && t - b[0].time > 8 * 16 * TPS) b.shift(); }
    else { for (let i = b.length - 1; i >= 0; i--) if (b[i].open && b[i].note === note) { b[i].gate = Math.max(30, t - b[i].time); b[i].open = false; break; } }
  };
  async function retroWrite(p, n) {
    const k = p + ':' + n;
    let b = (retroBuf[k] || []).map(e => ({ ...e, gate: e.open || !e.gate ? TPS : e.gate }));
    if (!b.length) { clipMsg(retroOn() ? 'Nothing played on ' + trackShort(p) + ' clip ' + (n + 1) + ' yet - play on it while the unit is running.' : 'Turn on Retrospective record in Settings first.'); return; }
    const BAR = 16 * TPS, last = b.reduce((m, e) => Math.max(m, e.time + e.gate), 0);
    let base = Math.floor(b[0].time / BAR) * BAR;
    let bars = Math.ceil((last - base) / BAR);                       // runs to the end of the last bar played in
    if (bars > 8) { base += (bars - 8) * BAR; bars = 8; b = b.filter(e => e.time >= base); }
    if (!b.length) return;
    const newLen = Math.max(1, bars) * 16;
    if (patSel[p] !== n) { sendSelects([[p, n]]); await sleep(400); patSel[p] = n; }
    MIDIManager.send(SEQTRAK.buildParamData(SEQTRAK.PATTERN_STEPS(p, n), [(newLen >> 7) & 0x7F, newLen & 0x7F]));
    trackLen[p] = newLen; if (p === seqTrack) seqLen = newLen;
    await sleep(200);
    if (p === seqTrack) await loadTrack();
    await rollEdit(p, [], b.map(e => ({ time: e.time - base, note: e.note, vel: e.vel, gate: Math.min(e.gate, bars * BAR) })));
    retroBuf[k] = [];
    madeClips.add(k); saveMade(); clipHas[p][n] = true; paintHas();
    clipMsg('Retro: ' + b.length + ' note' + (b.length === 1 ? '' : 's') + ', ' + bars + ' bar' + (bars === 1 ? '' : 's') + ' written into ' + trackShort(p) + ' clip ' + (n + 1) + '.');
  }
  // v9ai: remember what the last scan found so clips show filled straight away on the next visit
  const saveCache = () => { try { localStorage.setItem('fbClipCache', JSON.stringify(clipHas)); } catch (e) {} };
  try { const c = JSON.parse(localStorage.getItem('fbClipCache') || 'null'); if (Array.isArray(c)) c.forEach((row, p) => row && clipHas[p] && row.forEach((v, n) => { if (n < 6 && typeof v === 'boolean') clipHas[p][n] = v; })); } catch (e) {}
  function paintHas() {
    launchGrid.querySelectorAll('.lr-clip').forEach(c => {
      const v = clipHas[+c.dataset.track][+c.dataset.pat];
      c.classList.toggle('has', v === true); c.classList.toggle('empty', v === false);
    });
  }
  function sendSelects(list) {
    const msgs = list.map(([p, n]) => SEQTRAK.buildParam(SEQTRAK.PATTERN_SELECT(p).addr, n));
    if (MIDIManager.bridgeURL && MIDIManager.bridgeURL()) {
      const a = new Uint8Array(msgs.reduce((t, m) => t + m.length, 0)); let o = 0; msgs.forEach(m => { a.set(m, o); o += m.length; });
      MIDIManager.send(a);
    } else msgs.forEach(m => MIDIManager.send(m));
  }
  async function clipHasNotes(p) {
    if (!isDrumPart(p)) { const d = await askRetry(SEQTRAK.ROLL.readAddr(p, 0), 450, 2); return !!(d && d.length >= 8); }
    const rs = await Promise.all(Array.from({ length: 16 }, (_, st) => ask(SEQTRAK.STEP.readAddr(p, st), 700)));
    if (rs.some(d => d && d.length >= 6)) return true;
    for (let st = 0; st < 16; st++) if (rs[st] === null) { const d = await askRetry(SEQTRAK.STEP.readAddr(p, st), 500, 2); if (d && d.length >= 6) return true; }
    return false;
  }
  async function scanClips() {
    if (scanning) return;
    if (!MIDIManager.isConnected()) { scanMsg = 'Connect the SEQTRAK first.'; paintScanMsg(); return; }
    if (playing) { scanMsg = 'Stop playback first - scanning steps through every pattern.'; paintScanMsg(); return; }
    scanning = true; ensureMode();
    const was = patSel.slice();
    try {
      for (let n = 0; n < 6 && !playing; n++) {
        scanMsg = `Scanning row ${n + 1} of 6...`; paintScanMsg();
        sendSelects(SEQTRAK.TRACKS.map((t, p) => [p, n]));
        await sleep(380);
        for (let p = 0; p < 11 && !playing; p++) { setHas(p, n, await clipHasNotes(p)); }
        paintHas(); saveCache();
      }
      scanMsg = playing ? 'Scan stopped (playback started).' : '';
    } finally {
      sendSelects(was.map((n, p) => [p, n]));
      await sleep(350);
      scanning = false; paintScanMsg();
      readSteps();
    }
  }
  function renderLaunch() { renderClips(); renderTrackSel(); }
  function paintClips(p) {
    launchGrid.querySelectorAll(`.lr-clip[data-track="${p}"]`).forEach(c => {
      c.classList.toggle('on', +c.dataset.pat === patSel[p]);
      c.classList.remove('queued');
    });
    paintScenes();
  }
  let modeSet = false;
  function ensureMode() { if (!modeSet) { MIDIManager.send(SEQTRAK.buildParam(SEQTRAK.PATTERN_MODE, 1)); modeSet = true; } }
  async function confirmPattern(p, check) {
    const d = await askRetry(SEQTRAK.PATTERN_SELECT(p).addr, 500, 2);
    const was = patSel[p];
    if (d && d.length) patSel[p] = d[0];
    paintClips(p);
    if (was !== patSel[p]) {                                     // the sequencer shows the pattern now playing
      steps[p].fill(null); rollEvents[p] = null;
      if (p === seqTrack && launchVisible()) loadTrack();
      else if (seqMode === 'multi' && launchVisible()) { renderSeq(); }
    }
    if (p === seqTrack) document.querySelectorAll('.pattern-btn').forEach(b => b.classList.toggle('active', +b.dataset.pattern === patSel[p]));
    if (check && !scanning) { const n = patSel[p]; clipHasNotes(p).then(v => { if (!scanning && patSel[p] === n) { setHas(p, n, v); paintHas(); } }); }   // v9ac: a clip filled on the unit lights up when you go to it
  }
  function launchClip(p, n) {
    ensureMode();
    if (p !== selTrack) selectTrack(p);   // v9ai: pressing a clip makes its track the current one (app + unit)
    const c = launchGrid.querySelector(`.lr-clip[data-track="${p}"][data-pat="${n}"]`);
    if (c) c.classList.add('queued');
    queueLaunch([[p, n]]);
  }
  function launchScene(n) {
    ensureMode();
    SEQTRAK.TRACKS.forEach((t, p) => { const c = launchGrid.querySelector(`.lr-clip[data-track="${p}"][data-pat="${n}"]`); if (c) c.classList.add('queued'); });
    queueLaunch(SEQTRAK.TRACKS.map((t, p) => [p, n]));
  }
  function launchPlaying(v) { document.querySelectorAll('.launch-play').forEach(b => b.classList.toggle('on', v)); }
  onTracks(renderLaunch);
  document.querySelector('.tab[data-page="launch"]').addEventListener('click', async () => {
    renderTrackSel();
    if (!MIDIManager.isConnected()) { renderSeq(); return; }
    MIDIManager.send(SEQTRAK.buildRequest([0x30, 0x40, 0x76]));
    MIDIManager.send(SEQTRAK.buildRequest([0x30, 0x40, 0x7C]));       // v9ax: swing
    loadTrack();
  });
  async function readPatterns() { for (let p = 0; p < 11; p++) await confirmPattern(p); }
  document.querySelector('.tab[data-page="mix"]').addEventListener('click', () => { if (MIDIManager.isConnected()) readPatterns(); });
  // strip mute/solo buttons share the same state
  stripsEl.querySelectorAll('.strip[data-track]').forEach(s => {
    const p = +s.dataset.track, m = s.querySelector('.strip-m'), so = s.querySelector('.strip-s');
    if (m) { const nm = m.cloneNode(true); m.replaceWith(nm); nm.onclick = e => { e.stopPropagation(); setMute(p, !muted[p]); }; }
    if (so) { const ns = so.cloneNode(true); so.replaceWith(ns); ns.onclick = e => { e.stopPropagation(); setSolo(p); }; }
  });
  renderLaunch();

  // ======================================================
  // M-ONE PAGE — matches M-One VST plugin layout
  // ======================================================
  const m1LoadedName = document.getElementById('m1-loaded-name');
  let m1Target = 7, m1Loaded = null, m1PresetIdx = 0;

  // Sub-tab navigation
  document.querySelectorAll('.m1-subtab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.m1-subtab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('.m1-subpage').forEach(p => p.classList.remove('active'));
      document.getElementById(`m1-${tab.dataset.m1page}`).classList.add('active');
    });
  });

  // Target track: every SYNTH-type track (SYNTH 1/2 and any drum track re-typed to SYNTH)
  const m1TargetEl = document.querySelector('.m1-target');
  const m1TargetHooks = [];
  function buildM1Targets() {
    m1TargetEl.querySelectorAll('.m1-target-btn').forEach(b => b.remove());
    const parts = trackType.map((t, p) => t === 2 ? p : -1).filter(p => p >= 0);
    if (!parts.includes(m1Target)) m1Target = parts.includes(7) ? 7 : parts[0];
    parts.forEach(p => {
      const b = document.createElement('button');
      b.className = 'm1-target-btn' + (p === m1Target ? ' active' : '');
      b.dataset.track = p; b.textContent = trackShort(p);
      b.onclick = () => { if (p === selTrack) setM1Target(p); else selectTrack(p); };
      m1TargetEl.appendChild(b);
    });
    placeM1Reset();
  }
  function placeM1Reset() {
    document.querySelectorAll('.m1-learn .reset-btn').forEach(b => b.remove());
    document.querySelector('.m1-learn').appendChild(resetButton(m1Target, 'RESET SOUND'));
    if (soundNames[m1Target]) m1LoadedName.textContent = soundNames[m1Target];
  }
  function setM1Target(p) {
    if (p === m1Target || trackType[p] !== 2) return;
    m1Target = p;
    m1TargetEl.querySelectorAll('.m1-target-btn').forEach(x => x.classList.toggle('active', +x.dataset.track === p));
    placeM1Reset();
    m1TargetHooks.forEach(fn => fn());
  }
  trackSelHooks.push(p => { setM1Target(p); try { syncM1Pick(m1Target); } catch (e) {} });
  buildM1Targets();

  // ---- PLAY sub-page ----
  // Preset selector
  function updatePresetDisplay() {
    const s = M1_SOUNDS.getById(m1PresetIdx);
    if (!s) return;
    document.getElementById('m1-preset-label').textContent = `${s.cat.toUpperCase()} ${s.id}`;
    document.getElementById('m1-preset-name').textContent = s.name.replace('M1 ', '');
  }

  document.getElementById('m1-prev').addEventListener('click', () => {
    m1PresetIdx = (m1PresetIdx - 1 + 100) % 100;
    updatePresetDisplay();
    loadM1(M1_SOUNDS.getById(m1PresetIdx));
  });
  document.getElementById('m1-next').addEventListener('click', () => {
    m1PresetIdx = (m1PresetIdx + 1) % 100;
    updatePresetDisplay();
    loadM1(M1_SOUNDS.getById(m1PresetIdx));
  });

  updatePresetDisplay();

  // Quick Edit / Sound knobs: same look as the M-One plugin, now on documented SEQTRAK
  // parameters of the target synth part (SYNTH 1 = part 7, SYNTH 2 = part 8)
  const m1QE = document.getElementById('m1-quickedit-knobs');
  const m1SN = document.getElementById('m1-sound-knobs');
  function buildM1Knobs() {
    unreg(m1QE); unreg(m1SN); m1QE.innerHTML = ''; m1SN.innerHTML = '';
    const P = SEQTRAK.P, p = m1Target;
    const rl = (d, l) => Object.assign(d, { label: l });
    // The M1 sounds have a flat envelope stored (decay 0, sustain full), so offsets had nothing to push against.
    // These knobs write the elements' real envelope: DECAY = time to fall to SUSTAIN.
    const E = SEQTRAK.E;
    const susDef = Object.assign(E.aegSustain(p), { fan: E.aegD1Lvl(p).fan.concat(E.aegSustain(p).fan) });
    const row = krow([rl(E.cutoff(p), 'CUTOFF'), rl(E.reso(p), 'RESO'), E.aegAttack(p), E.aegRelease(p), rl(P.portaTime(p), 'PORTA'), rl(P.reverb(p), 'FX AMT')], 'var(--fb-cyan)');
    const sus = pk(susDef, 'var(--fb-cyan)');
    const decDef = E.aegDecay(p);
    const dec = reg(decDef, Knob.create(Object.assign({}, decDef, { color: 'var(--fb-cyan)', onChange: v => {
      sendDef(decDef, v);
      if (sus.getValue() >= 127) { sus.setValue(0); sendDef(susDef, 0); }      // decay needs somewhere to fall to
    } })));
    row.insertBefore(dec, row.children[3]); row.insertBefore(sus, row.children[4]);
    m1QE.appendChild(row);
    m1SN.appendChild(krow([P.volume(p), P.reverb(p), P.delay(p)], 'var(--fb-blue)'));
    requestDefs(defsIn(m1QE).concat(defsIn(m1SN)));
  }
  buildM1Knobs();
  m1TargetHooks.push(buildM1Knobs);

  // (BROWSE sub-page removed 25 Nov: the PLAY page's preset grid replaces it)

  // ---- FX sub-page: the SEQTRAK's own effects, as if the M1 were the internal synth ----
  // REVERB = send reverb + this track's reverb send, DELAY = send delay + delay send,
  // MOD = the track's insert (single) effect, EQ = the track's EQ. All documented addresses.
  const M1FX_COLORS = ['var(--fb-cyan)', 'var(--fb-orange)'];
  const m1FxCat = [0, 1];                      // panel 1 = REVERB, panel 2 = DELAY
  function m1FxContent(cat, p) {
    const F = SEQTRAK.FX, P = SEQTRAK.P;
    if (cat === 0) return { type: F.revType, on: F.revOn, knobs: [...F.revP, F.revReturn, Object.assign(P.reverb(p), { label: 'SEND' })] };
    if (cat === 1) return { type: F.dlyType, on: F.dlyOn, knobs: [...F.dlyP, F.dlyReturn, Object.assign(P.delay(p), { label: 'SEND' }), F.dlyToRev] };
    if (cat === 2) return { type: { kind: 'sx', addr: SEQTRAK.INS_TYPE(p), label: 'TYPE' }, knobs: F.trackP(p) };
    return { note: 'Track EQ', knobs: [P.eqLow(p), P.eqHigh(p)] };
  }
  function buildM1Fx(panel) {
    const n = panel + 1;
    const host = document.getElementById(`m1-fx${n}-knobs`);
    const tgl = document.getElementById(`m1-fx${n}-toggle`);
    unreg(host); host.innerHTML = '';
    const c = m1FxContent(m1FxCat[panel], m1Target);
    const top = document.createElement('div');
    top.className = 'm1-fx-type';
    if (c.type) { top.textContent = '—'; addTypeLabel(c.type, top); }
    else top.textContent = c.note;
    host.appendChild(top);
    host.appendChild(krow(c.knobs, M1FX_COLORS[panel]));
    // ON switch follows the effect's own on/off where it has one
    tgl.style.visibility = c.on ? 'visible' : 'hidden';
    tgl.onclick = null;
    if (c.on) {
      tgl.opts = c.on;
      tgl.setValue = v => tgl.classList.toggle('on', !!v);
      tgl.onclick = () => { tgl.classList.toggle('on'); sendDef(c.on, tgl.classList.contains('on') ? 1 : 0); };
      reg(c.on, tgl);
    }
    if (c.type) {
      requestDefs([c.on]);
      askRetry(c.type.addr, 600, 2).then(d => { if (d && d.length >= 2) setTypeName(SEQTRAK.keyOf(c.type), SEQTRAK.fxTypeName(d[0], d[1])); });
    }
    requestDefs(c.knobs);
  }
  [0, 1].forEach(panel => {
    const cats = document.getElementById(`m1-fx${panel + 1}-cats`);
    cats.querySelectorAll('.m1-fxcat').forEach((btn, i) => {
      btn.classList.toggle('active', i === m1FxCat[panel]);
      btn.addEventListener('click', () => {
        cats.querySelectorAll('.m1-fxcat').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        m1FxCat[panel] = i; buildM1Fx(panel);
      });
    });
    buildM1Fx(panel);
  });
  document.querySelector('.m1-subtab[data-m1page="lib"]').addEventListener('click', () => { buildM1Fx(0); buildM1Fx(1); });
  m1TargetHooks.push(() => { buildM1Fx(0); buildM1Fx(1); });

  // ---- PLAY page preset grid (M-One plugin style) ----
  const CAT_COL = { Piano: '#2d8cf0', Keyboard: '#40c8e0', Organ: '#e0a020', Bass: '#e04050', Guitar: '#e07030', Pad: '#9060e0',
    Strings: '#c040a0', Brass: '#e0c040', Woodwind: '#40c060', World: '#30b0a0', Mallet: '#80c040', Bell: '#a0d8ff', Rhythmic: '#f08030', SFX: '#8c9bb0', Lead: '#ff6aa0' };
  const pCats = document.getElementById('m1-pcats');
  const pGrid = document.getElementById('m1-pgrid');
  let pCat = 'ALL', pPage = 0;
  const PER_PAGE = 36;
  function buildPresetCats() {
    pCats.innerHTML = '';
    const counts = M1_SOUNDS.getCategoryCounts();
    ['ALL', ...M1_SOUNDS.CATEGORIES.filter(c => counts[c])].forEach(cat => {
      const b = document.createElement('button');
      b.className = 'm1-pcat' + (cat === pCat ? ' on' : '');
      b.style.setProperty('--cc', CAT_COL[cat] || '#2d8cf0');
      b.innerHTML = `${cat.toUpperCase()}<span>${cat === 'ALL' ? 100 : counts[cat]}</span>`;
      b.onclick = () => { pCat = cat; pPage = 0; buildPresetCats(); renderPresetGrid(); };
      pCats.appendChild(b);
    });
  }
  // v9q: whatever M1 sound the target track now holds (picked on the unit, the app or the Launchkey) is the lit tile
  function syncM1Pick(p) {
    if (p !== m1Target) return;
    const k = nameKey(soundNames[p]);
    const snd = k ? M1_SOUNDS.SOUNDS.find(x => nameKey(x.name) === k) : null;
    if (snd) { trackLib[p] = 'm1'; try { localStorage.setItem(LIB_KEY, JSON.stringify(trackLib)); } catch (e) {} }
    const id = snd ? snd.id : null;
    if (id === m1Loaded && (id === null || id === m1PresetIdx)) return;
    m1Loaded = id;
    if (snd) {
      m1PresetIdx = id;
      const list = M1_SOUNDS.getByCategory(pCat), at = list.findIndex(x => x.id === id);
      if (at < 0) { pCat = 'ALL'; if (typeof buildPresetCats === 'function') buildPresetCats(); }
      const l2 = M1_SOUNDS.getByCategory(pCat), at2 = l2.findIndex(x => x.id === id);
      if (at2 >= 0) pPage = Math.floor(at2 / PER_PAGE);
      if (typeof updatePresetDisplay === 'function') updatePresetDisplay();
    }
    renderPresetGrid();
  }
  function renderPresetGrid() {
    const list = M1_SOUNDS.getByCategory(pCat);
    const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    pPage = Math.min(pPage, pages - 1);
    pGrid.innerHTML = '';
    list.slice(pPage * PER_PAGE, pPage * PER_PAGE + PER_PAGE).forEach(s => {
      const t = document.createElement('button');
      t.className = 'm1-ptile' + (s.id === m1PresetIdx ? ' sel' : '') + (s.id === m1Loaded ? ' loaded' : '');
      t.style.setProperty('--cc', CAT_COL[s.cat] || '#2d8cf0');
      t.innerHTML = `<span class="m1-ptile-num">${String(s.id).padStart(2, '0')}</span><span class="m1-ptile-name">${s.name.replace(/^M1 /, '')}</span><span class="m1-ptile-cat">${s.cat}</span>`;
      t.onclick = () => { m1PresetIdx = s.id; updatePresetDisplay(); loadM1(s); renderPresetGrid(); };
      pGrid.appendChild(t);
    });
    const nav = document.getElementById('m1-ppages');
    nav.innerHTML = '';
    for (let i = 0; i < pages && pages > 1; i++) {
      const b = document.createElement('button');
      b.className = 'm1-ppage' + (i === pPage ? ' on' : '');
      b.textContent = `${i * PER_PAGE + 1}-${Math.min(list.length, (i + 1) * PER_PAGE)}`;
      b.onclick = () => { pPage = i; renderPresetGrid(); };
      nav.appendChild(b);
    }
  }
  buildPresetCats();
  renderPresetGrid();
  // keep the grid in step with the arrows
  ['m1-prev', 'm1-next'].forEach(id => document.getElementById(id).addEventListener('click', () => {
    const s = M1_SOUNDS.getById(m1PresetIdx);
    if (s && pCat !== 'ALL' && s.cat !== pCat) { pCat = 'ALL'; buildPresetCats(); }
    const list = M1_SOUNDS.getByCategory(pCat);
    pPage = Math.floor(list.findIndex(x => x.id === m1PresetIdx) / PER_PAGE) || 0;
    renderPresetGrid();
  }));

  // ---- Load sound ----
  // The 100 M1 sounds are user sounds with fixed catalogue numbers (4210-4309). They are loaded by number:
  // the app sends the user-bank slot, reads back which number landed (01 1p 33) and corrects itself, so every
  // sound loads without a LEARN pass. One load at a time; a newer pick replaces one still waiting.
  const learnBtn = document.getElementById('m1-learn');
  const learnStatus = document.getElementById('m1-learn-status');
  let loadChain = Promise.resolve(), loadTok = 0;
  function queueLoad(p, c) {
    const tok = ++loadTok;
    const run = async () => {
      if (tok !== loadTok) return null;                      // superseded while waiting
      editsHold = true;
      try { return await loadContent(p, c); } finally { editsHold = false; }
    };
    loadChain = loadChain.then(run, run);
    return loadChain.then(ok => (tok === loadTok ? ok : null));
  }
  // The M1 sounds sit at different numbers on each SEQTRAK (first unit 4210-4309, second unit 4096-4195).
  // Try the place that worked last, then the other, and check the NAME that landed on the track.
  const M1_STARTS = [4210, 4096], M1START_KEY = 'fbM1Start';
  let m1Start = parseInt(localStorage.getItem(M1START_KEY), 10) || 4210;
  const nameKey = s => String(s || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  async function queueLoadM1(p, sound) {
    const order = [m1Start].concat(M1_STARTS.filter(x => x !== m1Start));
    for (const st of order) {
      const ok = await queueLoad(p, st + sound.id);
      if (ok === null) return null;
      if (!ok) continue;
      await fetchName(p);
      if (nameKey(soundNames[p]) !== nameKey(sound.name)) continue;
      if (st !== m1Start) { m1Start = st; try { localStorage.setItem(M1START_KEY, String(st)); } catch (e) {} }
      return true;
    }
    return false;
  }
  learnBtn.textContent = 'CHECK M1';
  learnBtn.addEventListener('click', async () => {
    if (!MIDIManager.isConnected()) { learnStatus.textContent = 'Connect to the SEQTRAK first'; return; }
    const p = m1Target, was = curSound[p];
    learnStatus.textContent = 'Checking the M1 sounds on the SEQTRAK...';
    const first = await queueLoadM1(p, M1_SOUNDS.getById(0));
    const last = await queueLoadM1(p, M1_SOUNDS.getById(99));
    learnStatus.textContent = first && last ? 'All 100 M1 sounds found on the SEQTRAK' : 'The M1 sounds were not found where expected - are they still on this SEQTRAK?';
    if (was != null) await queueLoad(p, was);
    soundLoaded(p);
  });
  learnStatus.textContent = '';

  async function loadM1(sound) {
    m1Loaded = sound.id;
    if (typeof renderPresetGrid === 'function') renderPresetGrid();
    const p = m1Target;
    if (!MIDIManager.isConnected()) { m1LoadedName.textContent = `${sound.name} - connect the SEQTRAK`; return; }
    m1LoadedName.textContent = `${sound.name} → ${trackShort(p)}`;
    const ok = await queueLoadM1(p, sound);
    if (ok === null) return;                                 // a newer pick took over
    if (!ok) m1LoadedName.textContent = `${sound.name}: the SEQTRAK loaded something else - tap CHECK M1`;
    await soundLoaded(p);
    const el = document.getElementById('m1-loaded');
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 600);
  }

  // ---- LIBRARY: M1 programs applied live to the target track ----
  const libBanksEl = document.getElementById('lib-banks'), libProgsEl = document.getElementById('lib-progs');
  const libStatus = document.getElementById('lib-status'), libInfo = document.getElementById('lib-info');
  let libBanks = [], libSel = 0, libQuery = '', libLoadedKey = '', libAutoTried = false, libCat = 'ALL';
  const libCatsEl = document.createElement('div'); libCatsEl.className = 'm1-pcats lib-cats';
  libProgsEl.parentElement.insertBefore(libCatsEl, libProgsEl);
  async function refreshLib() {
    try { libBanks = await M1Lib.allBanks(); } catch (e) { libBanks = []; }
    // The user's own bank file is served by the bridge / the XL (/private/m1lib). v9j: fetch it whenever this
    // device has NO banks, FEWER banks than the file had last time, or no note of a finished install (Android can
    // throw the browser's storage away, and an install cut short used to stay part-done for good).
    const lb = (MIDIManager.bridgeURL && MIDIManager.bridgeURL()) || (location.protocol === 'http:' ? location.origin : null);
    let want = 0;
    try { want = parseInt(localStorage.getItem('fbM1LibCount') || '0', 10) || 0; } catch (e) {}
    if (lb && !libAutoTried && (!libBanks.length || !want || libBanks.length < want)) {
      libAutoTried = true;
      try {
        const r = await fetch(lb + '/private/m1lib', { cache: 'no-store' });
        if (r.ok) {
          const buf = await r.arrayBuffer();
          const u8 = new Uint8Array(buf);
          const n = (u8[0] === 0x4D && u8[1] === 0x31 && u8[2] === 0x4C && u8[3] === 0x42) ? new DataView(buf).getUint32(4, true) : 0;
          if (n && libBanks.length < n) {
            libStatus.textContent = `Installing your M1 banks (${n})...`;
            await M1Lib.importFiles([new File([buf], 'M1-Library.m1lib')]);
            libBanks = await M1Lib.allBanks();
          }
          if (n && libBanks.length >= n) { try { localStorage.setItem('fbM1LibCount', String(n)); } catch (e) {} }
        }
      } catch (e) { libAutoTried = false; }                       // e.g. bridge not up yet: try again on the next refresh
    }
    // v9k: ask the browser to KEEP this site's storage (works on the https / installed copy), so the banks are not
    // thrown away when the tablet runs low on space
    if (libBanks.length && navigator.storage && navigator.storage.persist) { try { navigator.storage.persist().catch(() => {}); } catch (e) {} }
    const nprog = libBanks.reduce((s, b) => s + b.progs.length, 0);
    libStatus.textContent = libBanks.length ? `${libBanks.length} banks · ${nprog.toLocaleString()} programs on this device` : 'No banks yet - tap IMPORT BANKS and pick your .syx / .m1b / .m1lib files';
    renderLib();
  }
  function renderLib() {
    const q = libQuery.toLowerCase();
    libBanksEl.innerHTML = '';
    libBanks.forEach((b, i) => {
      const progHit = q && b.progs.some(p => M1Lib.progName(p).toLowerCase().includes(q));
      if (q && !b.name.toLowerCase().includes(q) && !progHit) return;
      const el = document.createElement('button');
      el.className = 'lib-bank' + (i === libSel ? ' on' : '');
      el.innerHTML = `<span>${b.name}</span><em>${b.progs.length}</em>`;
      el.onclick = () => { libSel = i; renderLib(); };
      libBanksEl.appendChild(el);
    });
    libProgsEl.innerHTML = '';
    const bank = libBanks[libSel];
    libCatsEl.innerHTML = '';
    if (!bank) return;
    // categories, like the PLAY page: by the M1 sound each program is built on
    const descs = bank.progs.map(p => M1Lib.describe(p));
    const catOf = d => (d.mode === 2 ? 'Drums' : (M1_SOUNDS.getById(d.ms1) || {}).cat || 'Other');
    const counts = {}; descs.forEach(d => { const c = catOf(d); counts[c] = (counts[c] || 0) + 1; });
    if (libCat !== 'ALL' && !counts[libCat]) libCat = 'ALL';
    ['ALL', ...M1_SOUNDS.CATEGORIES.filter(c => counts[c]), ...['Drums', 'Other'].filter(c => counts[c])].forEach(cat => {
      const b = document.createElement('button');
      b.className = 'm1-pcat' + (cat === libCat ? ' on' : '');
      b.style.setProperty('--cc', CAT_COL[cat] || '#2d8cf0');
      b.innerHTML = `${cat.toUpperCase()}<span>${cat === 'ALL' ? descs.length : counts[cat]}</span>`;
      b.onclick = () => { libCat = cat; renderLib(); };
      libCatsEl.appendChild(b);
    });
    bank.progs.forEach((p, k) => {
      const d = descs[k];
      if (q && !bank.name.toLowerCase().includes(q) && !d.name.toLowerCase().includes(q)) return;
      if (libCat !== 'ALL' && catOf(d) !== libCat) return;
      const ms = M1_SOUNDS.getById(d.ms1);
      const t = document.createElement('button');
      const key = bank.name + '#' + k;
      t.className = 'lib-prog' + (key === libLoadedKey ? ' on' : '') + (d.mode === 2 ? ' drum' : '');
      t.style.setProperty('--cc', ms ? (CAT_COL[ms.cat] || '#2d8cf0') : '#556');
      t.innerHTML = `<span class="lp-num">${String(k).padStart(2, '0')}${d.mode === 1 ? ' · DBL' : d.mode === 2 ? ' · DRUM' : ''}</span><span class="lp-name">${d.name}</span><span class="lp-ms">${ms ? ms.name.replace(/^M1 /, '') : 'MS ' + d.ms1}</span>`;
      t.onclick = () => applyProgram(bank, k);
      libProgsEl.appendChild(t);
    });
  }
  // M1 effect -> the nearest SEQTRAK effect [type MSB, LSB] (effect-types table). Reverbs go to the send reverb,
  // delays to the send delay, everything else to the track's own effect (Insertion A).
  const M1REV = { 0: [1, 0x03], 1: [1, 0x00], 2: [1, 0x01], 3: [1, 0x13], 4: [1, 0x10], 5: [1, 0x12], 6: [1, 0x11], 7: [1, 0x11], 8: [1, 0x11] };
  const M1DLY = { 9: [2, 0x40], 10: [2, 0x00] };
  const M1INS = { 11: [3, 0x20], 12: [3, 0x00], 13: [4, 0x10], 14: [4, 0x00], 15: [5, 0x10], 16: [5, 0x00], 17: [6, 0x10], 18: [6, 0x10],
    20: [7, 0x00], 21: [7, 0x20], 23: [3, 0x30], 24: [6, 0x20] };
  const M1DUAL2 = [0, 3, 6, 9, 11, 13, 16, 18];             // second half of Delay/Hall ... Delay/Tremolo
  function applyM1Fx(d, part) {
    const P = SEQTRAK.P, F = SEQTRAK.FX;
    let rev = null, dly = null, ins = null, revSend = 0, dlySend = 0;
    const names = [];
    [0, 1].forEach(k => {
      const t = d.fx.type[k];
      if (t >= 33 || !d.fx.on[k]) return;
      names.push(M1Lib.FX_NAMES[t]);
      const amt = Math.round(d.fx.bal[k] * 0.9);             // M1 balance 0-100 -> send level
      (t >= 25 ? [9, M1DUAL2[t - 25]] : [t]).forEach(u => {
        if (M1REV[u]) { rev = rev || M1REV[u]; revSend = Math.max(revSend, amt); }
        else if (M1DLY[u]) { dly = dly || M1DLY[u]; dlySend = Math.max(dlySend, amt); }
        else if (M1INS[u]) ins = ins || M1INS[u];
      });
    });
    if (rev) MIDIManager.send(SEQTRAK.buildParamData(F.revType.addr, rev));
    if (dly) MIDIManager.send(SEQTRAK.buildParamData(F.dlyType.addr, dly));
    if (ins) MIDIManager.send(SEQTRAK.buildParamData(SEQTRAK.INS_TYPE(part), ins));
    sendDefRaw(P.reverb(part), Math.min(127, revSend));
    sendDefRaw(P.delay(part), Math.min(127, dlySend));
    // show what was set in the two effect panels
    m1FxCat[0] = 0; m1FxCat[1] = ins && !dly ? 2 : 1;
    [0, 1].forEach(panel => document.getElementById(`m1-fx${panel + 1}-cats`).querySelectorAll('.m1-fxcat').forEach((b, i) => b.classList.toggle('active', i === m1FxCat[panel])));
    return names;
  }
  async function applyProgram(bank, k) {
    const p = bank.progs[k], d = M1Lib.describe(p), part = m1Target;
    if (d.mode === 2) { libInfo.textContent = `${d.name}: M1 drum programs aren't supported on the SEQTRAK yet.`; return; }
    const ms = M1_SOUNDS.getById(d.ms1);
    if (!ms) { libInfo.textContent = `${d.name} uses multisound ${d.ms1}, which isn't one of the 100 on the SEQTRAK.`; return; }
    if (!MIDIManager.isConnected()) { libInfo.textContent = 'Connect the SEQTRAK first.'; return; }
    libLoadedKey = bank.name + '#' + k;
    m1LoadedName.textContent = `${d.name} (${bank.name}) → ${trackShort(part)}`;
    renderLib();
    const ok = await queueLoadM1(part, ms);
    if (ok === null) return;
    if (!ok) { libInfo.textContent = `${d.name}: couldn't load "${ms.name}" on the SEQTRAK - tap CHECK M1 on the PLAY tab.`; return; }
    M1Lib.paramsFor(d, part).forEach(([def, v]) => sendDefRaw(def, v));
    const fx = applyM1Fx(d, part);
    await sleep(250);
    fetchName(part);
    refreshKnobs(part);
    buildM1Fx(0); buildM1Fx(1);
    libInfo.textContent = `${d.name}: ${ms.name}${d.mode === 1 ? ' (double program - OSC 1 only for now)' : ''} · FX: ${fx.length ? fx.join(' + ') : 'none'} · cutoff ${d.cutoff}, EG int ${d.egInt}${d.oct1 ? ', octave ' + (d.oct1 > 0 ? '+' : '') + d.oct1 : ''}`;
  }
  document.getElementById('lib-files').addEventListener('change', async e => {
    const files = e.target.files;
    if (!files.length) return;
    libStatus.textContent = 'Importing...';
    try {
      const r = await M1Lib.importFiles(files, (i, n) => { libStatus.textContent = `Importing ${i}/${n}...`; });
      await refreshLib();
      libStatus.textContent += ` (added ${r.banks}${r.skipped ? ', skipped ' + r.skipped + ' files with no programs' : ''})`;
    } catch (err) { libStatus.textContent = 'Import failed: ' + err.message; }
    e.target.value = '';
  });
  document.getElementById('lib-search').addEventListener('input', e => { libQuery = e.target.value; renderLib(); });
  document.querySelector('.m1-subtab[data-m1page="lib"]').addEventListener('click', refreshLib);
  refreshLib();

  // ---- keep every label in step with what each track is ----
  onTracks(() => {
    stripsEl.querySelectorAll('.strip[data-track]').forEach(s => { const p = +s.dataset.track; s.querySelector('.strip-name').textContent = trackShort(p); const t = s.querySelector('.strip-type'); if (t) t.textContent = stripTypeText(p); });
    document.querySelectorAll('.track-chip[data-track]').forEach(c => { const p = +c.dataset.track; c.textContent = trackShort(p); c.title = soundNames[p] || ''; });
    buildSound(selTrack);
    buildM1Targets();
  });
  async function readTypes(ask) {
    const before = trackType.slice();
    for (let p = 0; p < 11; p++) {
      const d = await askRetry(SEQTRAK.TYPE_ADDR(p), 500, 2);
      if (d && d.length) trackType[p] = d[0];
    }
    tracksChanged();
    if (ask) for (let p = 0; p < 7; p++) if ((before[p] === 1 || before[p] === 3) && trackType[p] === 2) askLib(p);
  }

  // ---- Incoming MIDI: everything the SEQTRAK sends moves the matching control ----
  MIDIManager.onMidiMessage = (data) => {
    if (data[0] === 0xF0) {
      const pc = SEQTRAK.parseParamChange(data);
      if (!pc) return;
      if (window.__fbSettingsIn) window.__fbSettingsIn(pc);        // SETTINGS page (settings.js)
      if (pc.key === 'sx:304076' && pc.data.length >= 2) {
        const bpm = (pc.data[0] << 7) | pc.data[1];
        if (window.__fbTempoReply) window.__fbTempoReply(bpm);
        const bi = document.getElementById('seq-bpm-input'); if (bi) bi.value = bpm;
        return;
      }
      if (pc.key === 'sx:30407c' && pc.data.length >= 2) {       // v9ax: swing read back from the unit
        swingKnob.setValue((pc.data[0] << 7) | pc.data[1]);
        return;
      }
      const w = waiters.get(pc.key);
      if (w && w.length) { w.shift()(pc.data); }
      else if (pc.addr[0] === 0x01 && (pc.addr[1] & 0xF0) === 0x10 && pc.addr[2] === 0x35) setSoundName(pc.addr[1] & 0x0F, SEQTRAK.decodeName(pc.data));
      else if (pc.addr[0] === 0x01 && (pc.addr[1] & 0xF0) === 0x10 && pc.addr[2] === 0x3C && pc.data.length) setTrackType(pc.addr[1] & 0x0F, pc.data[0]);
      else if (pc.addr[0] === 0x01 && (pc.addr[1] & 0xF0) === 0x10 && pc.addr[2] === 0x33 && pc.data.length >= 2) {   // v9q: unit says a track's sound number changed
        const p = pc.addr[1] & 0x0F, n = (pc.data[0] << 7) | pc.data[1];
        if (p < 11 && n !== curSound[p]) onSoundChanged(p);
      }
      else if (pc.addr[0] === 0x01 && pc.addr[1] === 0x33 && pc.addr[2] === 0x01) setTimeout(() => readTypes(true), 300);   // a drum track was re-typed
      else if (pc.addr[0] === 0x30 && (pc.addr[1] & 0xF0) === 0x50 && pc.addr[2] === 0x0F && pc.data.length && !scanning) {   // v9ad: clip / pattern picked on the unit
        const p = pc.addr[1] & 0x0F, n = pc.data[0];
        if (p < 11 && n < 6 && n !== patSel[p]) {
          patSel[p] = n; steps[p].fill(null); rollEvents[p] = null; paintClips(p);
          if (p === seqTrack) {
            document.querySelectorAll('.pattern-btn').forEach(b => b.classList.toggle('active', +b.dataset.pattern === n));
            if (launchVisible()) loadTrack();
          } else if (seqMode === 'multi' && launchVisible()) renderSeq();
        }
      }
      else if (pc.addr[0] === 0x70 && (pc.addr[1] & 0xF0) === 0x40) {
        const p = pc.addr[1] & 0x0F, st = pc.addr[2], d = pc.data;
        if (p < 11 && st < 128 && !scanning) { steps[p][st] = stepOf(d); paintStep(p, st); if (d.length >= 6) markHas(p, true); }
      }
      if (pc.key === 'sx:011020' && pc.data.length) {                       // SequencerStatus: 1 playing / 0 stopped
        const on = !!pc.data[0];
        if (on !== playing) { if (on && playStep < 0) { playStep = 0; clkCount = 0; } setPlaying(on); }
      }
      if (pc.key === 'sx:011015' && pc.data.length) {                       // v9aw: current project - another one was loaded on the unit
        const pj = pc.data[0] & 7;
        if (pj !== curProject) { const first = curProject === null; curProject = pj; if (!first) resetForProject(); MIDIManager.send(SEQTRAK.buildRequest([0x01, 0x10, 0x16])); }
      }
      if (pc.key === 'sx:011016' && pc.data.length) { const pn = document.getElementById('project-name'); if (pn) pn.textContent = SEQTRAK.decodeName(pc.data); }
      if (pc.addr[0] === 0x30 && pc.addr[2] === 0x29 && pc.addr[1] >= 0x50 && pc.addr[1] < 0x50 + 11 && pc.data.length) showMute(pc.addr[1] - 0x50, pc.data[0] >= 0x40);   // v9aw: mute set on the unit
      if (pc.key === 'sx:011027' && pc.data.length) { if (pc.data[0] !== selTrack) selectTrack(pc.data[0], true); }      // track picked on the unit
      else if (pc.key === 'sx:011007' && pc.data.length) setPlug(pc.data[0]);                                            // headphones / line lead in or out
      else if (pc.key === 'sx:30407e' && pc.data.length && (pc.data[0] & 7) !== proj.scale) { proj.scale = pc.data[0] & 7; delete scaleSets[proj.scale]; if (seqMode === 'chord') renderSeq(); }
      else if (pc.key === 'sx:30407f' && pc.data.length) { const k = Math.max(0, Math.min(11, pc.data[0] - 0x40)); if (k !== proj.key) { proj.key = k; if (seqMode === 'chord') renderSeq(); } }
      if (pc.addr[0] === 0x30 && pc.addr[2] === 0x00 && pc.addr[1] >= 0x41 && pc.addr[1] <= 0x45 && pc.data.length >= 2) {
        setTypeName(pc.key, SEQTRAK.fxTypeName(pc.data[0], pc.data[1]));
      }
      if (pc.data.length) applyIncomingSoon(pc.key, pc.value, pc.data);
      return;
    }
    if (window.__fbVizIn) window.__fbVizIn(data);                        // VISUALS page (viz.js)
    const st = data[0] & 0xF0, ch = data[0] & 0x0F;
    if (st === 0xB0) {
      if (data[1] === 23 && ch < 11) { showMute(ch, data[2] >= 64); return; }
      applyIncomingSoon(`cc:${ch}:${data[1]}`, data[2]);
    }
    else if (st === 0xC0 && ch < 11) onSoundChanged(ch);                 // unit changed sound: follow it
    else if (data[0] === 0xFA) { playStep = 0; clkCount = 0; setPlaying(true); }
    else if (data[0] === 0xFB) { if (playStep < 0) playStep = 0; setPlaying(true); }
    else if (data[0] === 0xF8 || data[0] === 0xF9) clockIn(data[0]);
    else if (data[0] === 0xFC) setPlaying(false);
  };

  // v9aa: a SEQTRAK only sends SysEx / CC / Program Change over Bluetooth if its own Bluetooth settings are on (00 00 14 and 00 00 13).
  // A new unit has them off, so names, the pad row and track follow stay empty. If it never answers, offer to switch them on.
  let btGateAsked = false;
  async function btGateCheck() {
    if (btGateAsked || !MIDIManager.isBLE) return;
    if (await askRetry([0x30, 0x40, 0x76], 600, 4)) return;           // it answers: nothing to do
    if (!MIDIManager.isBLE) return;
    btGateAsked = true;
    const say = (t, bad) => { midiStatusText.textContent = t; midiStatusText.style.color = bad ? '#e04040' : '#40c060'; };
    if (!confirm('Your SEQTRAK is connected by Bluetooth but is not sending any data back (track names, pads, preset changes).\n\nIts Bluetooth data settings are probably switched off.\n\nTurn them on now? This changes two settings on the SEQTRAK (Bluetooth MIDI transmit SysEx, and transmit CC / Program Change). You can turn them off again in the Yamaha app.')) {
      say('Bluetooth is connected but the SEQTRAK is not sending data back (names, pads). Its Bluetooth data settings are off.', true); return;
    }
    MIDIManager.send(SEQTRAK.buildParam([0x00, 0x00, 0x14], 1));
    MIDIManager.send(SEQTRAK.buildParam([0x00, 0x00, 0x13], 0x70));
    await new Promise(r => setTimeout(r, 600));
    if (await askRetry([0x30, 0x40, 0x76], 600, 4)) { say('Bluetooth data turned on - reading your SEQTRAK...'); syncAll(); }
    else say('Still no reply over Bluetooth. Plug the SEQTRAK in by USB once, or hold ALL + SWING and reconnect.', true);
  }

  // read everything on screen once connected
  function syncAll() {
    const defs = [SEQTRAK.MASTER_VOLUME, SEQTRAK.HP_VOLUME];
    MIDIManager.send(SEQTRAK.buildRequest(SEQTRAK.HP_PLUG));
    MIDIManager.send(SEQTRAK.buildRequest(SEQTRAK.CURRENT_PART));
    MIDIManager.send(SEQTRAK.buildRequest([0x01, 0x10, 0x20]));
    MIDIManager.send(SEQTRAK.buildRequest([0x01, 0x10, 0x15]));      // v9aw: current project + its name
    MIDIManager.send(SEQTRAK.buildRequest([0x01, 0x10, 0x16]));
    SEQTRAK.TRACKS.forEach((t, p) => defs.push(SEQTRAK.P.volume(p), SEQTRAK.P.pan(p)));
    requestDefs(defs.concat(defsIn(sndGrid), defsIn(document.getElementById('page-dx'))));
    MIDIManager.send(SEQTRAK.buildRequest([0x30, 0x40, 0x76]));
    MIDIManager.send(SEQTRAK.buildRequest([0x30, 0x40, 0x7C]));       // v9ax: swing
    SEQTRAK.TRACKS.forEach((t, p) => MIDIManager.send(SEQTRAK.buildRequest([0x30, 0x50 | p, 0x29])));   // v9aw: read each track's mute
    (async () => { await readTypes(); for (let p = 0; p < 11; p++) { await readSoundNo(p); await fetchName(p); paintEdited(p); } await readPatterns(); if (launchVisible()) loadTrack(); })();
  }

  // ---- Init MIDI ----
  const ok = await MIDIManager.init();
  refreshLib();                                    // now the bridge is known: pick up the local M1 banks if the library is empty
  if (ok && MIDIManager.autoConnect()) {
    updateMidiStatus(true, MIDIManager.getConnectionName());
    setTimeout(syncAll, 800);
  }
  const bleBtn = document.getElementById('midi-ble');
  if (bleBtn) {
    if (!MIDIManager.bleSupported()) {
      bleBtn.disabled = true;
      document.getElementById('midi-ble-help').textContent = 'Bluetooth needs Chrome on Android (or PC) and the https copy of this app.';
    }
    bleBtn.addEventListener('click', async () => {
      midiStatusText.style.color = '';
      midiStatusText.textContent = 'Looking for SEQTRAK over Bluetooth...';
      try {
        const name = await MIDIManager.connectBLE();
        const live = MIDIManager.isConnected();      // v9aw: the link can drop while connecting (fix from swazi-71)
        midiStatusText.textContent = live ? 'Connected to ' + name + ' over Bluetooth!' : 'Bluetooth link dropped during connect';
        midiStatusText.style.color = live ? '#40c060' : '#e04040';
        updateMidiStatus(live, name);
      } catch (e) {
        midiStatusText.textContent = 'Bluetooth: ' + e.message;
        midiStatusText.style.color = '#e04040';
      }
    });
  }
  MIDIManager.onDisconnect = () => updateMidiStatus(false);
  // Bluetooth status light: green connected, amber reconnecting, red lost (tap MIDI to retry)
  MIDIManager.onBleState = st => {
    midiBtn.classList.toggle('reconnecting', st === 'reconnecting');
    if (st === 'connected') { updateMidiStatus(true, BLEMidi.name()); setTimeout(syncAll, 600); setTimeout(btGateCheck, 2500); }
    else if (st === 'reconnecting') { midiBtn.classList.remove('connected'); midiBtn.querySelector('.midi-label').textContent = 'RECONNECTING...'; }
    else if (st === 'lost') { updateMidiStatus(false); midiBtn.querySelector('.midi-label').textContent = 'BT LOST - TAP'; }
    else if (st === 'off') { updateMidiStatus(false); }
  };
  // standalone/https copy: try the SEQTRAK used last time without asking
  if (location.protocol === 'https:') MIDIManager.autoBLE().then(n => { if (n) updateMidiStatus(true, n); });
  const syncBtn = document.getElementById('midi-sync');
  if (syncBtn) syncBtn.addEventListener('click', syncAll);

})();
