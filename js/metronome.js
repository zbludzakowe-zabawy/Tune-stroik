// Metronom – klasyczny, z wahadłem zaczepionym na dole.
// Niezależny od stroika: własny stan, własny kontekst audio, własny zapis.
// Dźwięk planowany z wyprzedzeniem w Web Audio (dokładny rytm),
// a wahadło rysowane według zegara audio, więc zawsze trafia w kliknięcie.
(() => {
  'use strict';
  const M = window.Metronome;
  const $ = (id) => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  // ---------- stan (zapisywany w localStorage) ----------
  const STORE = 'tune-stroik-metronom';
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } })();
  const intIn = (v, lo, hi, def) => (Number.isInteger(v) && v >= lo && v <= hi ? v : def);
  const st = {
    mode: saved.mode === 'metro' ? 'metro' : 'tuner',
    bpm: intIn(saved.bpm, M.MIN_BPM, M.MAX_BPM, 120),
    // nazwa wybrana z listy – pokazywana zamiast wyliczonej, aż do ręcznej zmiany tempa
    picked: M.TEMPOS.some((t) => t.name === saved.picked) ? saved.picked : null,
    accent: intIn(saved.accent, 0, 8, 4), // 0 = bez akcentu
    sub: intIn(saved.sub, 1, 16, 1),
  };
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) { /* trudno */ } };

  // ---------- stała wysokość ekranu ----------
  // Wysunięta klawiatura (wpisywanie BPM, szukanie tempa) skraca okno; bez tego
  // cały widok by się przeskalował i metronom „skakał”. Wysokość zmieniamy tylko
  // przy obrocie / zmianie szerokości albo gdy nikt nie pisze.
  const typing = () => document.activeElement?.matches?.('input[type="text"], input[type="search"]');
  let lastW = innerWidth;
  function fixHeight() {
    if (typing() && innerWidth === lastW) return;
    lastW = innerWidth;
    document.documentElement.style.setProperty('--app-h', `${innerHeight}px`);
  }
  fixHeight();
  addEventListener('resize', fixHeight);

  // ---------- przełącznik Strojenie / Metronom ----------
  const modeSwitch = $('mode-switch');
  function setMode(mode) {
    st.mode = mode;
    document.body.classList.toggle('metro', mode === 'metro');
    modeSwitch.querySelectorAll('button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === mode)));
    if (mode === 'metro') {
      requestAnimationFrame(placeBpm);
      // mikrofon stroika nie jest potrzebny na metronomie
      window.Tuner?.mic?.stop();
    } else {
      stop();
      // na panelu strojenia mikrofon domyślnie włączony
      window.Tuner?.mic?.start();
    }
    save();
  }
  modeSwitch.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (b && b.dataset.mode !== st.mode) setMode(b.dataset.mode);
  });

  // ---------- rysunek metronomu ----------
  const PIVOT = { x: 150, y: 300 };
  const AMP = 30; // wychylenie wahadła w stopniach
  // pozycja ciężarka: wolno = wysoko, szybko = nisko (jak w prawdziwym metronomie)
  const weightY = (bpm) => {
    const f = (Math.log(bpm) - Math.log(M.MIN_BPM)) / (Math.log(M.MAX_BPM) - Math.log(M.MIN_BPM));
    return 92 + f * 158;
  };
  // odwrotnie: położenie ciężarka → tempo (do przeciągania suwaka na wahadle)
  const bpmAtY = (y) => {
    const f = Math.min(1, Math.max(0, (y - 92) / 158));
    return Math.round(Math.exp(Math.log(M.MIN_BPM) + f * (Math.log(M.MAX_BPM) - Math.log(M.MIN_BPM))));
  };
  const scaleMarks = [20, 30, 40, 60, 80, 100, 120, 160, 200, 300];
  const stage = $('metro-stage');
  stage.insertAdjacentHTML('beforeend', `
    <svg class="metro-svg" viewBox="0 0 300 370" role="img" aria-label="Metronom">
      <defs>
        <linearGradient id="m-wood" x1="0" x2="1">
          <stop offset="0" stop-color="#2a0a13"/><stop offset=".45" stop-color="#6a1f33"/><stop offset="1" stop-color="#2a0a13"/>
        </linearGradient>
        <linearGradient id="m-face" x1="0" x2="1">
          <stop offset="0" stop-color="#d9c39a"/><stop offset=".5" stop-color="#f6ead0"/><stop offset="1" stop-color="#d9c39a"/>
        </linearGradient>
        <linearGradient id="m-gold" x1="0" x2="1">
          <stop offset="0" stop-color="#a87b2e"/><stop offset=".5" stop-color="#f3d88f"/><stop offset="1" stop-color="#a87b2e"/>
        </linearGradient>
      </defs>
      <rect class="m-base" x="26" y="326" width="248" height="24" rx="6"/>
      <path class="m-body" d="M40 330 L111 50 Q115 36 129 36 L171 36 Q185 36 189 50 L260 330 Z"/>
      <path class="m-face" d="M86 300 L128 62 L172 62 L214 300 Z"/>
      <g class="m-scale">${scaleMarks.map((b) => {
        const y = weightY(b).toFixed(1);
        return `<line x1="142" x2="158" y1="${y}" y2="${y}"/><text x="139" y="${y}">${b}</text>`;
      }).join('')}</g>
      <g class="m-pendulum" id="m-pendulum">
        <line class="m-rod" x1="150" y1="${PIVOT.y}" x2="150" y2="22"/>
        <path class="m-weight" id="m-weight" d=""/>
        <rect class="m-weight-hit" id="m-weight-hit" x="112" width="76" height="56" rx="10"
          role="slider" tabindex="0" aria-label="Ciężarek metronomu – przesuń, aby zmienić tempo"
          aria-valuemin="${M.MIN_BPM}" aria-valuemax="${M.MAX_BPM}"/>
      </g>
      <circle class="m-pivot" cx="${PIVOT.x}" cy="${PIVOT.y}" r="9"/>
    </svg>`);
  const pendulum = $('m-pendulum');
  const weight = $('m-weight');
  const weightHit = $('m-weight-hit');
  // liczba BPM: prawy dolny róg przy lewej krawędzi obudowy, na wysokości „20” na skali
  const svgEl = stage.querySelector('.metro-svg');
  const bpmBig = $('bpm-big');
  function placeBpm() {
    const ctm = svgEl.getScreenCTM();
    if (!ctm) return;
    const p = new DOMPoint(92, weightY(M.MIN_BPM) + 4).matrixTransform(ctm);
    const s = stage.getBoundingClientRect();
    // lewa krawędź jak napis „Akcent” pod spodem; gdy brak miejsca – tuż przy obudowie
    const lbl = document.querySelector('.metro-controls .opt-lbl').getBoundingClientRect();
    const left = Math.min(lbl.left - s.left, p.x - s.left - bpmBig.offsetWidth);
    bpmBig.style.left = `${Math.max(4, left)}px`;
    bpmBig.style.top = `${p.y - s.top}px`;
  }
  new ResizeObserver(placeBpm).observe(stage);
  addEventListener('resize', placeBpm);
  const setAngle = (deg) => pendulum.setAttribute('transform', `rotate(${deg.toFixed(2)} ${PIVOT.x} ${PIVOT.y})`);

  // ---------- wybór tempa: lista rozwijana z wyszukiwaniem ----------
  const pick = $('tempo-pick');
  const tempoBtn = $('tempo-btn');
  const pop = $('tempo-pop');
  const search = $('tempo-search');
  const list = $('tempo-list');
  const top = (t) => (t.to === 25 ? 24 : Math.min(t.to, M.MAX_BPM)); // górna wartość jak w tabeli
  const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  let matches = [];
  let hi = 0; // podświetlona pozycja (klawiatura)

  function fillList() {
    const q = norm(search.value.trim());
    // najpierw nazwy zaczynające się od wpisanego tekstu, potem pozostałe trafienia
    const starts = M.TEMPOS.filter((t) => norm(t.name).startsWith(q));
    const rest = M.TEMPOS.filter((t) => !starts.includes(t) && (norm(t.name).includes(q) || norm(t.meaning).includes(q)));
    matches = [...starts, ...rest];
    hi = Math.min(hi, Math.max(0, matches.length - 1));
    const current = $('tempo-name').textContent.split('/');
    list.innerHTML = matches.length
      ? matches.map((t, i) => `<li role="option" data-name="${t.name}" aria-selected="${current.includes(t.name)}" class="${i === hi ? 'hi' : ''}">
          <b>${t.name}</b><span class="t-mean">${t.meaning}</span><span class="t-range">${t.from}–${top(t)}</span></li>`).join('')
      : '<li class="empty">Brak takiego tempa</li>';
  }
  // przewija tylko samą listę (scrollIntoView przesuwał też całą stronę)
  function showHi(center) {
    const li = list.querySelector('.hi');
    if (!li) return;
    if (center) list.scrollTop = li.offsetTop - (list.clientHeight - li.offsetHeight) / 2;
    else if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
    else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight;
  }
  function openPop() {
    pop.hidden = false;
    tempoBtn.setAttribute('aria-expanded', 'true');
    search.value = '';
    hi = Math.max(0, M.TEMPOS.findIndex((t) => t.name === $('tempo-name').textContent.split('/')[0]));
    fillList();
    showHi(true);
    // na telefonie nie wysuwamy klawiatury od razu – lista wystarcza; pisać można po stuknięciu w pole
    if (!matchMedia('(pointer: coarse)').matches) search.focus({ preventScroll: true });
  }
  function closePop() {
    pop.hidden = true;
    tempoBtn.setAttribute('aria-expanded', 'false');
  }
  function choose(name) {
    const t = M.TEMPOS.find((x) => x.name === name);
    if (t) setBpm(t.mid, t.name);
    closePop();
  }
  tempoBtn.addEventListener('click', () => (pop.hidden ? openPop() : closePop()));
  search.addEventListener('input', () => { hi = 0; fillList(); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % Math.max(1, matches.length);
      fillList();
      showHi(false);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (matches[hi]) choose(matches[hi].name);
    } else if (e.key === 'Escape') {
      closePop(); tempoBtn.focus();
    }
  });
  list.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-name]');
    if (li) choose(li.dataset.name);
  });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pick.contains(e.target)) closePop(); });

  // ---------- akcent i podział ----------
  const accentSeg = $('accent-seg');
  accentSeg.innerHTML = Array.from({ length: 9 }, (_, n) =>
    `<button role="radio" data-n="${n}" aria-label="${n ? `Akcent co ${n}` : 'Bez akcentu'}">${n}</button>`).join('');
  accentSeg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-n]');
    if (!b) return;
    st.accent = +b.dataset.n;
    save(); render();
  });
  const setSub = (n) => { st.sub = Math.min(16, Math.max(1, n)); save(); render(); };

  // ---------- tempo ----------
  const bpmRange = $('bpm-range');
  function setBpm(bpm, picked = null) {
    st.bpm = M.clampBpm(bpm);
    st.picked = picked;
    save(); render();
  }
  bpmRange.addEventListener('input', () => setBpm(+bpmRange.value));

  // przeciąganie ciężarka na wahadle – jak w prawdziwym metronomie:
  // w górę = wolniej, w dół = szybciej. Działa też, gdy wahadło się kołysze
  // (punkt dotyku przeliczamy do układu obróconego wahadła).
  let grab = null;   // przesunięcie palca względem górnej krawędzi ciężarka
  let dragY = null;  // położenie ciężarka w trakcie przeciągania – płynne, nie co 1 BPM
  let raf = 0;
  const localY = (e) => {
    const ctm = pendulum.getScreenCTM();
    return ctm ? new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()).y : null;
  };
  // jedno odświeżenie na klatkę ekranu, choćby palec wysyłał więcej zdarzeń
  const dragFrame = () => {
    raf = 0;
    if (dragY == null) return;
    st.bpm = M.clampBpm(bpmAtY(dragY));
    st.picked = null;
    render();
  };
  weightHit.addEventListener('pointerdown', (e) => {
    const y = localY(e);
    if (y == null) return;
    e.preventDefault();
    grab = y - weightY(st.bpm);
    dragY = weightY(st.bpm);
    weightHit.setPointerCapture(e.pointerId);
    svgEl.classList.add('dragging');
  });
  weightHit.addEventListener('pointermove', (e) => {
    if (grab == null) return;
    const y = localY(e);
    if (y == null) return;
    dragY = Math.min(weightY(M.MAX_BPM), Math.max(weightY(M.MIN_BPM), y - grab));
    if (!raf) raf = requestAnimationFrame(dragFrame);
  });
  const endDrag = () => {
    if (grab == null) return;
    grab = null; dragY = null;
    cancelAnimationFrame(raf); raf = 0;
    svgEl.classList.remove('dragging');
    save(); render(); // ciężarek dosuwa się łagodnie dokładnie do wybranego tempa
  };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => weightHit.addEventListener(ev, endDrag));
  // iPhone: bez tego przeglądarka potrafi przejąć gest jako przewijanie / powiększanie
  weightHit.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  weightHit.addEventListener('keydown', (e) => {
    // ↓ = ciężarek w dół = szybciej (jak na rysunku)
    const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (d == null) return;
    e.preventDefault();
    setBpm(st.bpm + d);
  });

  // wpisywanie tempa z klawiatury: duża liczba BPM to pole tekstowe
  const bpmInput = $('bpm-input');
  bpmInput.addEventListener('focus', () => bpmInput.select());
  bpmInput.addEventListener('input', () => { bpmInput.value = bpmInput.value.replace(/\D/g, ''); });
  bpmInput.addEventListener('change', () => {
    const v = parseInt(bpmInput.value, 10);
    if (Number.isFinite(v)) setBpm(v); else render();
  });
  bpmInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') bpmInput.blur();
    if (e.key === 'Escape') { bpmInput.value = st.bpm; bpmInput.blur(); }
  });

  // przyciski −/+: stuknięcie = 1, przytrzymanie = szybkie powtarzanie
  function holdRepeat(btn, fn) {
    let t1 = 0, t2 = 0;
    const end = () => { clearTimeout(t1); clearInterval(t2); };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      fn();
      t1 = setTimeout(() => { t2 = setInterval(fn, 70); }, 400);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, end));
    btn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  holdRepeat($('bpm-minus'), () => setBpm(st.bpm - 1));
  holdRepeat($('bpm-plus'), () => setBpm(st.bpm + 1));
  holdRepeat($('sub-minus'), () => setSub(st.sub - 1));
  holdRepeat($('sub-plus'), () => setSub(st.sub + 1));

  // ---------- widok ----------
  const dots = $('beat-dots');
  function render() {
    const names = st.picked ? [st.picked] : M.temposFor(st.bpm).map((t) => t.name);
    $('tempo-name').textContent = names.join('/');
    if (document.activeElement !== bpmInput) bpmInput.value = st.bpm;
    bpmRange.value = st.bpm;
    accentSeg.querySelectorAll('button').forEach((b) => {
      const on = +b.dataset.n === st.accent;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    $('sub-val').textContent = st.sub;
    $('sub-note').textContent = st.sub === 1 ? 'bez podziału' : `${st.sub} ${plural(st.sub)}`;
    $('sub-minus').disabled = st.sub <= 1;
    $('sub-plus').disabled = st.sub >= 16;
    // kropki: jedna na każde uderzenie w grupie akcentowej (bez akcentu – jedna zwykła)
    const n = Math.max(1, st.accent);
    if (dots.childElementCount !== n || dots.dataset.acc !== String(st.accent)) {
      dots.dataset.acc = st.accent;
      dots.innerHTML = Array.from({ length: n }, (_, i) => `<i class="${i === 0 && st.accent ? 'acc' : ''}"></i>`).join('');
    }
    const y = dragY ?? weightY(st.bpm);
    weight.setAttribute('d', `M133 ${y} L167 ${y} L172 ${y + 28} L128 ${y + 28} Z`);
    weightHit.setAttribute('y', y - 14);
    weightHit.setAttribute('aria-valuenow', st.bpm);
    weightHit.setAttribute('aria-valuetext', `${st.bpm} BPM`);
  }
  const plural = (n) => (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'kliknięcia' : 'kliknięć') + ' na uderzenie';

  // ---------- dźwięk ----------
  let ctx = null;
  let playing = false;
  let timer = 0;
  let nextTime = 0;   // czas następnego kliknięcia (zegar audio)
  let beat = 0;       // numer uderzenia
  let subIdx = 0;     // numer kliknięcia w obrębie uderzenia
  let startTime = 0;
  let beats = [];     // zaplanowane uderzenia: { time, n, dur }
  let wakeLock = null;

  const SOUNDS = {
    accent: { f: 1750, g: 0.9 },
    beat: { f: 1150, g: 0.6 },
    sub: { f: 820, g: 0.28 },
  };
  function click(time, kind) {
    const s = SOUNDS[kind];
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = s.f;
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(s.g, time + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.connect(g).connect(ctx.destination);
    o.start(time);
    o.stop(time + 0.06);
  }

  function schedule() {
    const ahead = ctx.currentTime + 0.12;
    while (nextTime < ahead) {
      const dur = 60 / st.bpm;
      if (subIdx === 0) {
        click(nextTime, st.accent && beat % st.accent === 0 ? 'accent' : 'beat');
        beats.push({ time: nextTime, n: beat, dur });
        if (beats.length > 8) beats.shift();
      } else {
        click(nextTime, 'sub');
      }
      nextTime += dur / st.sub;
      if (++subIdx >= st.sub) { subIdx = 0; beat++; }
    }
  }

  const LEAD = 0.25; // rozbieg wahadła ze środka do pierwszego wychylenia
  async function start() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') await ctx.resume();
    playing = true;
    beat = 0; subIdx = 0; beats = [];
    startTime = ctx.currentTime;
    nextTime = startTime + LEAD;
    schedule();
    timer = setInterval(schedule, 25);
    pendulum.classList.remove('rest');
    btn.classList.add('on');
    btn.setAttribute('aria-label', 'Stop');
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (e) { /* brak */ }
    requestAnimationFrame(frame);
  }
  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    try { wakeLock?.release(); } catch (e) { /* brak */ }
    wakeLock = null;
    btn.classList.remove('on');
    btn.setAttribute('aria-label', 'Start');
    pendulum.classList.add('rest');
    setAngle(0);
    dots.querySelectorAll('i').forEach((d) => d.classList.remove('on'));
  }

  // ---------- animacja wahadła ----------
  function frame() {
    if (!playing) return;
    const now = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    let b = null;
    for (const x of beats) if (x.time <= now) b = x;
    if (!b) {
      // rozbieg: ze środka w prawo, do pierwszego uderzenia
      const q = Math.min(1, Math.max(0, (now - startTime) / LEAD));
      setAngle(AMP * Math.sin((q * Math.PI) / 2));
    } else {
      // uderzenie = skrajne wychylenie; parzyste w prawo, nieparzyste w lewo
      const p = Math.min(1, (now - b.time) / b.dur);
      setAngle((b.n % 2 === 0 ? 1 : -1) * AMP * Math.cos(Math.PI * p));
      const pos = st.accent ? b.n % st.accent : 0;
      const flash = now - b.time < 0.12;
      dots.querySelectorAll('i').forEach((d, i) => {
        d.classList.toggle('on', i === pos);
        d.classList.toggle('hit', i === pos && flash);
      });
    }
    requestAnimationFrame(frame);
  }

  const btn = $('btn-metro');
  btn.addEventListener('click', () => (playing ? stop() : start()));
  // spacja = start/stop (na komputerze)
  document.addEventListener('keydown', (e) => {
    if (st.mode !== 'metro' || e.code !== 'Space' || e.target.closest('button, input, li')) return;
    e.preventDefault();
    playing ? stop() : start();
  });
  // w tle przeglądarka gubi rytm – zatrzymujemy
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { stop(); save(); }
  });

  pendulum.classList.add('rest');
  render();
  setMode(st.mode);
})();
