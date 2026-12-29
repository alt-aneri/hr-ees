/* ============================================================
   ALAT 06 · GODIŠNJA SIMULACIJA — sučelje

   Jezgra (model.js) spaja kalibrirani model s /simulator/ (profili izmjereni
   iz ENTSO-E) i satne cijene iz paketa EES-RH v1.2 (price-data.js). NE
   prepisivati je jezgrom iz tog paketa: ona nema kalibraciju.
   Popis godina čita se iz PRICES, pa nova godina ne traži izmjenu sučelja.

   Pomoćne funkcije ($, $$, svgEl, fmt) dolaze iz app.js, koji se učitava prije.
   ============================================================ */
(function godisnja() {
  'use strict';
  const box = $('#gCtrl');
  if (!box) return;
  if (typeof simulate === 'undefined' || typeof PRICES === 'undefined') {
    $('#gErr').hidden = false;
    return;
  }

  const MJ = ['sij', 'velj', 'ožu', 'tra', 'svi', 'lip', 'srp', 'kol', 'ruj', 'lis', 'stu', 'pro'];
  // 1. siječnja u modelu je četvrtak (kalendar 2026.)
  const DAN = ['čet', 'pet', 'sub', 'ned', 'pon', 'uto', 'sri'];
  const TECH = [
    ['nuc', 'Nuklearna', 'var(--c-nuk)'],
    ['bio', 'Biomasa', 'var(--kv220)'],
    ['ror', 'Protočne HE', 'var(--c-hidro-2)'],
    ['wind', 'Vjetar', 'var(--c-vjetar)'],
    ['pv', 'Sunce', 'var(--c-sunce)'],
    ['acc', 'Akumulacijske HE', 'var(--c-hidro)'],
    ['coal', 'Ugljen', 'var(--c-ugljen)'],
    ['gas', 'Plin', 'var(--c-termo)'],
    ['imp', 'Uvoz', 'var(--muted)'],
    ['ens', 'Nepokriveno', 'var(--kv400)']
  ];
  const IZVOZ = ['exp', 'Izvoz', 'var(--c-geo)'];

  // [id, naziv, min, max, korak, jedinica, decimale]
  const GRUPE = [
    ['Tržište i razmjena', true, [
      ['mktPrice', 'Prosječna cijena', 30, 250, 5, '€/MWh', 0],
      ['ntcMW', 'Prekogranični kapacitet', 0, 3500, 50, 'MW', 0]]],
    ['Potrošnja', true, [
      ['demandTWh', 'Godišnja potrošnja', 14, 28, 0.5, 'TWh', 1]]],
    ['Nuklearna (udio RH)', true, [
      ['nucMW', 'Snaga', 0, 2000, 10, 'MW', 0],
      ['nucAvail', 'Raspoloživost', 70, 98, 1, '%', 0]]],
    ['Hidroelektrane', false, [
      ['hydrology', 'Hidrologija', 55, 140, 5, '% prosjeka', 0],
      ['rorMW', 'Protočne HE', 0, 1500, 10, 'MW', 0],
      ['accMW', 'Akumulacijske HE', 0, 2500, 10, 'MW', 0]]],
    ['Vjetar i sunce', false, [
      ['windMW', 'Vjetroelektrane', 0, 5000, 50, 'MW', 0],
      ['windCF', 'Faktor iskorištenja VE', 0.18, 0.38, 0.01, '', 2],
      ['pvMW', 'Sunčane elektrane', 0, 8000, 50, 'MW', 0],
      ['pvCF', 'Faktor iskorištenja SE', 0.10, 0.18, 0.005, '', 3]]],
    ['Termoelektrane', false, [
      ['gasMW', 'Plinske TE', 0, 2500, 10, 'MW', 0],
      ['gasFuel', 'Cijena plina', 10, 120, 1, '€/MWh', 0],
      ['coalMW', 'Ugljen (TE Plomin)', 0, 500, 10, 'MW', 0],
      ['bioMW', 'BE-TO Osijek i Sisak', 0, 100, 1, 'MW', 0],
      ['co2Price', 'Cijena CO₂', 0, 250, 5, '€/t', 0]]]
  ];
  const PRESETS = {
    base: {},
    dry: { hydrology: 65, mktPrice: 110 },
    nekp: { demandTWh: 19.5, windMW: 2000, pvMW: 2500 },
    krsko2: { nucMW: 1448 }
  };
  const PAR = {};
  GRUPE.forEach(g => g[2].forEach(p => { PAR[p[0]] = p; }));

  const state = { ...DEFAULTS };
  let week = 3, res = null;

  /* ---------- kontrole ---------- */
  const seg = (id, opts) => '<div class="seg" id="' + id + '">' +
    opts.map(o => '<button type="button" data-v="' + o[0] + '">' + o[1] + '</button>').join('') + '</div>';
  const slider = p => '<div class="ctrl" id="row-' + p[0] + '"><label for="g-' + p[0] + '">' + p[1] +
    ' · <b id="v-' + p[0] + '"></b> ' + p[5] + '</label><input type="range" id="g-' + p[0] +
    '" min="' + p[2] + '" max="' + p[3] + '" step="' + p[4] + '"></div>';
  const EXTRA = {
    'Tržište i razmjena':
      '<div class="ctrl"><label>Izvor cijene</label>' + seg('gMode', [['historical', 'Povijesna'], ['synthetic', 'Sintetska']]) + '</div>' +
      '<div class="ctrl" id="row-year"><label for="gYear">Godina cijena</label><select id="gYear">' +
      Object.keys(PRICES).sort().reverse().map(y => '<option value="' + y + '">' + y + '.</option>').join('') + '</select></div>' +
      '<div class="ctrl" id="row-regime"><label for="gRegime">Oblik dana</label><select id="gRegime">' +
      [['2023', '2023., mjereno'], ['2024', '2024., mjereno'], ['2025', '2025., mjereno'],
        ['2030sporo', '2030., pohrana kasni (projekcija)'], ['2030brzo', '2030., pohrana sustiže (projekcija)']]
        .map(o => '<option value="' + o[0] + '">' + o[1] + '</option>').join('') + '</select></div>',
    'Potrošnja':
      '<div class="ctrl"><label for="gWeather">Vremenske prilike</label><select id="gWeather">' +
      ['A', 'B', 'C', 'D', 'E'].map((n, i) => '<option value="' + (i + 1) + '">sintetska godina ' + n + '</option>').join('') + '</select></div>',
    'Hidroelektrane':
      '<div class="ctrl"><label>Rad akumulacija</label>' + seg('gAcc', [['peak', 'U vrhu'], ['flat', 'Ravnomjerno']]) + '</div>'
  };
  box.innerHTML = GRUPE.map(g => '<details' + (g[1] ? ' open' : '') + '><summary>' + g[0] + '</summary>' +
    (EXTRA[g[0]] || '') + g[2].map(slider).join('') + '</details>').join('');

  const showVal = id => { $('#v-' + id).textContent = fmt(state[id], PAR[id][6]); };
  const markSeg = (id, v) => $$('#' + id + ' button').forEach(b => {
    b.classList.toggle('on', b.dataset.v === v);
    b.setAttribute('aria-pressed', b.dataset.v === v);
  });
  function sync() {
    for (const id in PAR) { $('#g-' + id).value = state[id]; showVal(id); }
    $('#gYear').value = state.priceYear;
    $('#gRegime').value = state.priceRegime;
    $('#gWeather').value = state.weatherYear;
    markSeg('gMode', state.priceMode);
    markSeg('gAcc', state.accStrategy);
    const hist = state.priceMode === 'historical';
    $('#row-year').hidden = !hist;
    $('#row-mktPrice').hidden = hist;
    $('#row-regime').hidden = hist;
  }

  let deb;
  const queue = () => {
    // vlastita izmjena više nije nijedan od gotovih scenarija
    $$('#gPresets button').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-pressed', 'false'); });
    clearTimeout(deb);
    deb = setTimeout(run, 120);
  };
  for (const id in PAR) $('#g-' + id).addEventListener('input', e => { state[id] = +e.target.value; showVal(id); queue(); });
  // godina cijena i vremenske prilike su okruženje, ne scenarij: ne gase odabrani scenarij
  $('#gYear').addEventListener('change', e => { state.priceYear = e.target.value; run(); });
  $('#gRegime').addEventListener('change', e => { state.priceRegime = e.target.value; run(); });
  $('#gWeather').addEventListener('change', e => { state.weatherYear = +e.target.value; run(); });
  $$('#gMode button').forEach(b => b.addEventListener('click', () => { state.priceMode = b.dataset.v; sync(); run(); }));
  $$('#gAcc button').forEach(b => b.addEventListener('click', () => { state.accStrategy = b.dataset.v; sync(); queue(); }));
  $$('#gPresets button').forEach(b => b.addEventListener('click', () => {
    // scenariji su usporedivi samo uz iste cijene i vrijeme, pa njih ne diramo
    const { priceYear, priceMode, priceRegime, weatherYear } = state;
    Object.assign(state, DEFAULTS, { priceYear, priceMode, priceRegime, weatherYear }, PRESETS[b.dataset.v]);
    clearTimeout(deb);
    markSeg('gPresets', b.dataset.v);
    sync(); run();
  }));

  /* ---------- pokazatelji ---------- */
  function renderKPI(k) {
    const m = k.mix, oie = m.ror + m.acc + m.wind + m.pv;
    const src = state.priceMode === 'historical' ? 'CROPEX, ' + state.priceYear + '.' : 'sintetska';
    $('#gKpi').innerHTML = [
      ['Tržišna cijena', fmt(k.avgPrice), '€/MWh', 'prosjek · ' + src],
      ['Uvoz', fmt(m.imp, 1), 'TWh', fmt(k.importShare * 100, 1) + ' % potrošnje · najviše ' + fmt(k.maxImportMW) + ' MW'],
      ['Izvoz', fmt(k.exportTWh, 1), 'TWh', 'ograničeno ' + fmt(k.curtGWh) + ' GWh · preljev HE ' + fmt(k.spillGWh) + ' GWh'],
      ['Varijabilni trošak', fmt(k.costVarMEur), 'mil. €', 'gorivo, CO₂, uvoz minus izvoz'],
      ['Ukupni trošak', fmt(k.costMEur), 'mil. €', 'uz fiksnih ' + fmt(k.costFixMEur) + ' mil. € · ' + fmt(k.avgCost) + ' €/MWh'],
      ['Emisije CO₂', fmt(k.co2Mt, 2), 'Mt', 'plin ' + fmt(m.gas, 1) + ' TWh · ugljen ' + fmt(m.coal, 1) + ' TWh'],
      ['OIE + hidro', fmt(oie / k.demandTWh * 100), '%', fmt(oie, 1) + ' od ' + fmt(k.demandTWh, 1) + ' TWh'],
      ['Vrijednost sunca', fmt(k.capture.pvPct), '%', fmt(k.capture.pv) + ' €/MWh uz prosjek potrošnje ' + fmt(k.capture.avg) + ' · vjetar ' + fmt(k.capture.windPct) + ' %'],
      ['Nepokriveno', fmt(k.ensGWh, 1), 'GWh', k.ensHours ? '⚠ manjak u ' + fmt(k.ensHours) + ' h' : 'potrošnja pokrivena svih 8760 h']
    ].map(c => '<div class="card stat"><small>' + c[0] + '</small><b>' + c[1] + ' <u>' + c[2] + '</u></b><p>' + c[3] + '</p></div>').join('');
    $('#gMc').textContent = 'Granični trošak uz odabrane cijene goriva i CO₂: plin ' + fmt(k.mcGas) + ' €/MWh, ugljen ' + fmt(k.mcCoal) + ' €/MWh.';
  }

  /* ---------- crtanje ---------- */
  const W = 760, M = { l: 56, r: 14 };
  const txt = (svg, x, y, s, anchor) => {
    svgEl('text', { x, y, class: 'ax', 'text-anchor': anchor || 'start' }, svg).textContent = s;
  };
  function ticks(lo, hi, n) {
    const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(f => f * p).find(s => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
    return out;
  }
  function yAxis(svg, Y, lo, hi, unit, d) {
    ticks(lo, hi, 5).forEach(v => {
      svgEl('line', { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v), stroke: v === 0 ? 'var(--muted)' : 'var(--line)' }, svg);
      txt(svg, M.l - 8, Y(v) + 3.5, fmt(v, d), 'end');
    });
    txt(svg, 4, 12, unit);
  }
  const line = (pts, c, w, svg) => svgEl('path', { d: 'M' + pts.join('L'), fill: 'none', stroke: c, 'stroke-width': w, 'stroke-linejoin': 'round' }, svg);

  const tip = $('#gTip');
  function showTip(ev, host, html) {
    host.appendChild(tip);
    tip.innerHTML = html;
    tip.style.opacity = 1;
    const r = host.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    tip.style.left = Math.max(0, Math.min(r.width - tip.offsetWidth, x + (x > r.width / 2 ? -tip.offsetWidth - 14 : 14))) + 'px';
    tip.style.top = Math.max(0, y - tip.offsetHeight / 2) + 'px';
  }
  const hideTip = () => { tip.style.opacity = 0; $$('.gcross').forEach(e => e.remove()); };
  const row = (c, n, v) => '<tr><td><i style="background:' + c + '"></i>' + n + '</td><td>' + v + '</td></tr>';
  const svgX = (svg, ev) => { const r = svg.getBoundingClientRect(); return (ev.clientX - r.left) / r.width * W; };

  const datum = h => {
    let d = Math.floor(h / 24), m = 0;
    while (d >= DAYS_M[m]) d -= DAYS_M[m++];
    return (d + 1) + '. ' + MJ[m];
  };

  function renderWeek() {
    const hr = res.hourly, a = (week - 1) * 168, N = 168;
    const X = i => M.l + i / (N - 1) * (W - M.l - M.r);
    const sl = k => hr[k].slice(a, a + N);
    const load = sl('load'), exp = sl('exp'), price = sl('price');

    // --- dispečing
    const svg = $('#gWeek'), Ht = 320, t = 20, b = 24;
    svg.innerHTML = '';
    const act = TECH.map(q => [q, sl(q[0])]).filter(q => q[1].some(v => v > 0.5));
    const tot = load.map((_, i) => act.reduce((s, q) => s + q[1][i], 0));
    const hi = Math.max(...tot, ...load) * 1.04, lo = -Math.max(...exp) * 1.05;
    const Y = v => t + (hi - v) / (hi - lo) * (Ht - t - b);
    yAxis(svg, Y, lo, hi, 'MW', 0);
    let base = new Array(N).fill(0);
    const area = (lower, upper, c) => svgEl('path', {
      d: 'M' + upper.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).join('L') + 'L' +
        lower.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)).reverse().join('L') + 'Z',
      fill: c, stroke: 'var(--panel)', 'stroke-width': 0.8
    }, svg);
    act.forEach(([q, v]) => { const up = base.map((x, i) => x + v[i]); area(base, up, q[2]); base = up; });
    if (lo < -1) area(exp.map(v => -v), new Array(N).fill(0), IZVOZ[2]);
    line(load.map((v, i) => X(i).toFixed(1) + ',' + Y(v).toFixed(1)), 'var(--ink)', 2, svg);

    // --- cijena, ista vremenska os
    const sp = $('#gPrice'), Hp = 150, tp = 20, bp = 24;
    sp.innerHTML = '';
    const ph = Math.max(10, ...price) * 1.05, pl = Math.min(0, ...price) * 1.05;
    const Yp = v => tp + (ph - v) / (ph - pl) * (Hp - tp - bp);
    yAxis(sp, Yp, pl, ph, '€/MWh', 0);
    line(price.map((v, i) => X(i).toFixed(1) + ',' + Yp(v).toFixed(1)), 'var(--kv400)', 2, sp);

    [[svg, Ht], [sp, Hp]].forEach(([s, hh]) => {
      for (let d = 0; d < 7; d++) {
        if (d) svgEl('line', { x1: X(d * 24), x2: X(d * 24), y1: 20, y2: hh - 24, stroke: 'var(--line)', 'stroke-dasharray': '2 4' }, s);
        txt(s, X(d * 24 + 12), hh - 8, DAN[(week - 1) * 7 % 7 + d], 'middle');
      }
      s.onpointermove = ev => {
        const i = Math.max(0, Math.min(N - 1, Math.round((svgX(s, ev) - M.l) / (W - M.l - M.r) * (N - 1))));
        $$('.gcross').forEach(e => e.remove());
        [[svg, Ht], [sp, Hp]].forEach(([q, h2]) => svgEl('line', { class: 'gcross', x1: X(i), x2: X(i), y1: 20, y2: h2 - 24, stroke: 'var(--ink)' }, q));
        showTip(ev, $('#gWeekBox'), '<b>' + datum(a + i) + ', ' + String(i % 24).padStart(2, '0') + ' h</b><table>' +
          row('var(--kv400)', 'Cijena', fmt(price[i], 1) + ' €/MWh') + row('var(--paper)', 'Potrošnja', fmt(load[i]) + ' MW') +
          act.filter(q => q[1][i] > 0.5).reverse().map(([q, v]) => row(q[2], q[1], fmt(v[i]) + ' MW')).join('') +
          (exp[i] > 0.5 ? row(IZVOZ[2], IZVOZ[1], fmt(exp[i]) + ' MW') : '') + '</table>');
      };
      s.onpointerleave = hideTip;
    });
    $('#gWeekLbl').textContent = datum(a) + ' – ' + datum(a + N - 1);
    $('#gWeekR').value = week;
  }

  function renderMonth() {
    const hr = res.hourly, svg = $('#gMonth'), Ht = 280, t = 20, b = 24;
    const sum = k => { let h = 0; return DAYS_M.map(d => { let s = 0; for (const e = h + d * 24; h < e; h++) s += hr[k][h]; return s / 1e6; }); };
    const act = TECH.map(q => [q, sum(q[0])]).filter(q => q[1].some(v => v > 5e-4));
    const load = sum('load'), exp = sum('exp'), price = sum('price').map((v, i) => v * 1e6 / (DAYS_M[i] * 24));
    const hi = Math.max(...load.map((v, i) => Math.max(v, act.reduce((s, q) => s + q[1][i], 0)))) * 1.06, lo = -Math.max(...exp) * 1.1;
    const Y = v => t + (hi - v) / (hi - lo) * (Ht - t - b), bw = (W - M.l - M.r) / 12;
    svg.innerHTML = '';
    yAxis(svg, Y, lo, hi, 'TWh', 1);
    for (let m = 0; m < 12; m++) {
      const x = M.l + m * bw + bw * 0.18, w = bw * 0.64;
      let s = 0;
      const rect = (from, to, c) => svgEl('rect', { x, width: w, y: Y(to), height: Math.max(0, Y(from) - Y(to)), fill: c, stroke: 'var(--panel)', 'stroke-width': 0.8 }, svg);
      act.forEach(([q, v]) => { rect(s, s + v[m], q[2]); s += v[m]; });
      if (exp[m] > 5e-4) rect(-exp[m], 0, IZVOZ[2]);
      svgEl('line', { x1: x - 5, x2: x + w + 5, y1: Y(load[m]), y2: Y(load[m]), stroke: 'var(--ink)', 'stroke-width': 2.5 }, svg);
      txt(svg, x + w / 2, Ht - 8, MJ[m], 'middle');
    }
    svg.onpointermove = ev => {
      const m = Math.max(0, Math.min(11, Math.floor((svgX(svg, ev) - M.l) / bw)));
      showTip(ev, $('#gMonthBox'), '<b>' + MJ[m] + '</b><table>' + row('var(--kv400)', 'Cijena', fmt(price[m]) + ' €/MWh') +
        row('var(--paper)', 'Potrošnja', fmt(load[m], 2) + ' TWh') +
        act.slice().reverse().map(([q, v]) => row(q[2], q[1], fmt(v[m], 2) + ' TWh')).join('') +
        (exp[m] > 5e-4 ? row(IZVOZ[2], IZVOZ[1], fmt(exp[m], 2) + ' TWh') : '') + '</table>');
    };
    svg.onpointerleave = hideTip;

    // ista tablica za čitače ekrana i za prepisivanje brojki
    const cols = act.concat([[IZVOZ, exp], [['', 'Potrošnja'], load]]);
    $('#gTable').innerHTML = '<table><tr><th>Mjesec</th><th>Cijena €/MWh</th>' + cols.map(q => '<th>' + q[0][1] + '</th>').join('') + '</tr>' +
      MJ.map((n, m) => '<tr><td>' + n + '</td><td>' + fmt(price[m]) + '</td>' + cols.map(q => '<td>' + fmt(q[1][m], 2) + '</td>').join('') + '</tr>').join('') + '</table>';
  }

  function renderLDC() {
    const hr = res.hourly, svg = $('#gLdc'), Ht = 260, t = 20, b = 24;
    const sorted = a => Array.from(a).sort((x, y) => y - x);
    const L = sorted(hr.load), R = sorted(hr.load.map((v, i) => v - hr.wind[i] - hr.pv[i] - hr.ror[i] - hr.nuc[i]));
    const hi = L[0] * 1.04, lo = Math.min(0, R[8759]) * 1.05;
    const X = i => M.l + i / 8759 * (W - M.l - M.r), Y = v => t + (hi - v) / (hi - lo) * (Ht - t - b);
    svg.innerHTML = '';
    yAxis(svg, Y, lo, hi, 'MW', 0);
    for (let h = 0; h <= 8000; h += 2000) txt(svg, X(h), Ht - 8, fmt(h) + ' h', h ? 'middle' : 'start');
    [[L, 'var(--ink)'], [R, 'var(--kv400)']].forEach(([s, c]) => {
      const p = [];
      for (let i = 0; i < 8760; i += 40) p.push(X(i).toFixed(1) + ',' + Y(s[i]).toFixed(1));
      p.push(X(8759).toFixed(1) + ',' + Y(s[8759]).toFixed(1));
      line(p, c, 2, svg);
    });
    svg.onpointermove = ev => {
      const i = Math.max(0, Math.min(8759, Math.round((svgX(svg, ev) - M.l) / (W - M.l - M.r) * 8759)));
      $$('.gcross').forEach(e => e.remove());
      svgEl('line', { class: 'gcross', x1: X(i), x2: X(i), y1: t, y2: Ht - b, stroke: 'var(--muted)' }, svg);
      showTip(ev, $('#gLdcBox'), '<b>' + fmt(i + 1) + ' h u godini barem</b><table>' + row('var(--paper)', 'Opterećenje', fmt(L[i]) + ' MW') +
        row('var(--kv400)', 'Rezidual', fmt(R[i]) + ' MW') + '</table>');
    };
    svg.onpointerleave = hideTip;
  }

  $('#gLeg').innerHTML = TECH.concat([IZVOZ]).map(q => '<span><i style="background:' + q[2] + '"></i>' + q[1] + '</span>').join('') +
    '<span><i style="background:var(--ink);height:3px;width:18px"></i>Potrošnja</span>';
  $('#gWeekR').addEventListener('input', e => { week = +e.target.value; hideTip(); renderWeek(); });

  function run() {
    res = simulate(state);
    hideTip();
    renderKPI(res.kpi); renderWeek(); renderMonth(); renderLDC();
  }
  markSeg('gPresets', 'base');
  sync();
  run();
})();
