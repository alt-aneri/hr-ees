/* ===================== EES-RH model — analitička jezgra =====================
   Satna simulacija (8760 h) elektroenergetskog sustava RH.
   Sloj 1: pokrivanje krivulje opterećenja (bilanca po satu)
   Sloj 2: optimiranje — peak-shaving akumulacijskih HE + merit-order termo/uvoz
   Sve jedinice: snaga MW, energija MWh (KPI u TWh/GWh), trošak €.
============================================================================ */

const DAYS_M = [31,28,31,30,31,30,31,31,30,31,30,31];
const H = 8760;

function monthOfHour() {
  const m = new Array(H);
  let h = 0;
  for (let mo = 0; mo < 12; mo++)
    for (let d = 0; d < DAYS_M[mo]; d++)
      for (let k = 0; k < 24; k++) m[h++] = mo;
  return m;
}
const MOH = monthOfHour();

/* ---------- Financije: anualizirani fiksni troškovi ----------
   CAPEX €/kW, fiksni O&M €/kW·god, vijek godina. Anualizacija CRF-om uz WACC.
   Nuklearna kalibrirana na zadanih ~12 mlrd € za 1100 MW → ~10 900 €/kW.
   Napomena: sva instalirana snaga tretira se "greenfield" (i postojeća, sunk,
   postrojenja) — apsolutni iznos je precijenjen, ali usporedba scenarija je fer. */
const WACC = 0.07;
const FIN = {
  nuc:  { capex: 10900, fom: 110, life: 60 },
  ror:  { capex: 3200,  fom: 45,  life: 80 },
  acc:  { capex: 2600,  fom: 40,  life: 80 },
  wind: { capex: 1300,  fom: 35,  life: 25 },
  pv:   { capex: 700,   fom: 12,  life: 30 },
  gas:  { capex: 900,   fom: 25,  life: 30 },
  coal: { capex: 2000,  fom: 50,  life: 40 },
  bio:  { capex: 3500,  fom: 120, life: 25 },
};
function crf(life) { const q = Math.pow(1 + WACC, life); return WACC * q / (q - 1); }
function annualFixedCost(p) {
  const mw = { nuc: p.nucMW, ror: p.rorMW, acc: p.accMW, wind: p.windMW,
               pv: p.pvMW, gas: p.gasMW, coal: p.coalMW, bio: p.bioMW };
  let tot = 0;
  for (const k in FIN) tot += mw[k] * 1000 * (FIN[k].capex * crf(FIN[k].life) + FIN[k].fom);
  return tot; // €/god
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- Oblik tržišne cijene kroz dan (cjenovni režimi) ----------
   Faktor prema godišnjem prosjeku, po satu 0-23; mktPrice zadaje razinu,
   režim zadaje oblik. 2023/2024/2025 su IZMJERENI oblici iz HR day-ahead
   cijena (ENTSO-E/CROPEX niz; 15-min podaci 2025. usrednjeni na sat).

   Zašto tablica, a ne funkcija domaćeg opterećenja: HR je cjenovni
   primatelj — cijenu uvozi zajedno sa strujom, a podnevni pad dolazi od
   solara regije (DE ~100 GW, IT ~35 GW), ne od domaćeg opterećenja. Stara
   formula price = f(opterećenja) davala je OBRNUT dnevni oblik (podne
   najskuplje umjesto najjeftinije; korelacija profila sa stvarnim 0,30,
   s tablicom 0,97 izvan uzorka).

   Oblik se ubrzano produbljuje (faktor u 13 h: 1,03 u 2018. → 0,79 u
   2023. → 0,66 u 2024. → 0,57 u 2025.), pa je režim namjerno KONTROLA,
   ne konstanta — nijedna fiksna tablica ne stari dobro. Tablice osvježiti
   kad stigne nova godina podataka.

   2030-ice su PROJEKCIJE, ne mjerenja:
   - "sporo" = pojačanje obrasca 2025. (k=2,5): pohrana kasni za OIE
     (Enervis 2025-30: 390 GW OIE vs 93 GW pohrane), podne ide u
     negativno — u skladu s trendom negativnih satnih cijena u HR
     (23 h u 2018. → 194 h u 2024. → 257 h u 2025., 97 % podnevnih).
   - "brzo" = asimetrično: baterije kupuju podne pa dižu dno (jedini
     konsenzusni učinak pohrane u literaturi) i blago ravnaju večernji
     vrh; dno ipak dublje nego 2025. jer solar i dalje raste. */
const PRICE_REGIMES = {
  2023: [
    0.890, 0.816, 0.776, 0.738, 0.762, 0.854, 1.029, 1.168,
    1.168, 1.053, 0.931, 0.868, 0.827, 0.789, 0.808, 0.922,
    1.049, 1.190, 1.330, 1.442, 1.369, 1.197, 1.079, 0.944,
  ],
  2024: [
    0.877, 0.801, 0.758, 0.737, 0.748, 0.834, 1.014, 1.158,
    1.089, 0.911, 0.771, 0.707, 0.667, 0.656, 0.710, 0.877,
    1.078, 1.284, 1.527, 1.776, 1.667, 1.315, 1.095, 0.943,
  ],
  2025: [
    0.955, 0.890, 0.859, 0.844, 0.865, 0.955, 1.112, 1.217,
    1.104, 0.900, 0.729, 0.636, 0.587, 0.571, 0.639, 0.804,
    1.046, 1.256, 1.449, 1.611, 1.570, 1.273, 1.130, 0.997,
  ],
  '2030sporo': [
    0.886, 0.725, 0.648, 0.610, 0.662, 0.887, 1.281, 1.544,
    1.261, 0.750, 0.323, 0.091, -0.034, -0.071, 0.097, 0.511,
    1.115, 1.639, 2.123, 2.529, 2.426, 1.682, 1.325, 0.993,
  ],
  '2030brzo': [
    0.985, 0.919, 0.887, 0.871, 0.892, 0.985, 1.148, 1.256,
    1.140, 0.913, 0.711, 0.600, 0.541, 0.523, 0.603, 0.800,
    1.087, 1.243, 1.403, 1.537, 1.503, 1.257, 1.166, 1.029,
  ],
};

/* ---------- Krivulja opterećenja ---------- */
/* Sezonski faktori potrošnje (siječanj..prosinac). Izmjereno: ENTSO-E
   satno opterećenje HR, prosjek 2024.+2025. Ranija sintetska pretpostavka
   precjenjivala je zimu (1,19 vs stvarnih 1,09) i podcjenjivala ljeto
   (1,06 vs 1,12) — hrvatski ljetni vrh je turistički, ne samo klimatizacijski. */
const SEAS_LOAD = [1.09,1.05,0.96,0.88,0.85,0.97,1.12,1.07,0.95,0.93,1.02,1.11];
/* Dnevni profili potrošnje (0-23 h, lokalno vrijeme), izmjereno iz ENTSO-E
   za HR, prosjek 2024.+2025.: zima = prosinac/siječanj/veljača, ljeto =
   lipanj/srpanj/kolovoz.

   Ranija sintetika za LJETO imala je vrh u podne (1,18 u 11-12 h). Stvarni
   ljetni vrh je VEČERNJI (1,20 u 20 h), a minimum ujutro (0,75 u 4 h) —
   potvrđeno i neovisnim internim podacima. Odstupanje je išlo do 0,25. */
const DIU_W = [0.83,0.77,0.74,0.73,0.74,0.80,0.94,1.04,1.10,1.11,1.10,1.10,1.08,1.05,1.03,1.04,1.09,1.15,1.17,1.17,1.15,1.11,1.03,0.93];
const DIU_S = [0.90,0.82,0.78,0.76,0.75,0.76,0.84,0.93,0.98,1.01,1.02,1.06,1.08,1.08,1.07,1.07,1.08,1.12,1.16,1.19,1.20,1.19,1.13,1.01];

function buildLoad(p, rnd) {
  const raw = new Array(H);
  let h = 0, sum = 0;
  for (let mo = 0; mo < 12; mo++) {
    const winterW = Math.max(0, Math.cos((mo - 0.5) * Math.PI / 6)); // 1 zimi, 0 ljeti
    for (let d = 0; d < DAYS_M[mo]; d++) {
      const dow = (h / 24 + 3) % 7;                 // 1.1. = četvrtak (2026 → čet)
      const wk = dow >= 6 ? 0.87 : (dow >= 5 ? 0.93 : 1.0);
      const dayNoise = 1 + (rnd() - 0.5) * 0.05;    // dnevna varijacija (temperatura)
      for (let k = 0; k < 24; k++) {
        const diu = DIU_W[k] * winterW + DIU_S[k] * (1 - winterW);
        const v = SEAS_LOAD[mo] * wk * diu * dayNoise * (1 + (rnd() - 0.5) * 0.02);
        raw[h] = v; sum += v; h++;
      }
    }
  }
  const scale = (p.demandTWh * 1e6) / sum;
  for (let i = 0; i < H; i++) raw[i] *= scale;
  return raw;
}

/* ---------- Sunce ---------- */
/* Mjesečna korekcija sunca. Izvedeno iz ENTSO-E proizvodnje 2025., podijeljeno
   modelovom baseline sinusoidom (duljina dana) i korigirano za rast kapaciteta
   (mjesečni kumulativni maksimum kao proxy instalirane snage).

   Obuhvaća i naoblaku i sezonsku visinu sunca, koju sinusoida ne vidi — zato
   je zimska vrijednost puno niža nego u ranijoj pretpostavci (0,19 vs 0,55).
   Utječe SAMO na raspodjelu kroz godinu; ukupnu proizvodnju i dalje normira
   pvCF, pa nesigurnost proxyja ne pomiče godišnji zbroj.

   Oprez: ENTSO-E vidi uglavnom prijenosnu mrežu — krovni solari (oko 1,1 GW
   od ukupno ~1,25 GW) nisu u podacima, pa su RAZINE neupotrebljive; oblik jest. */
const CLOUD_M = [0.19,0.29,0.44,0.58,0.80,1.00,0.96,0.70,0.50,0.36,0.20,0.17];
function buildSolar(p, rnd) {
  const out = new Array(H).fill(0);
  let h = 0, sum = 0;
  for (let mo = 0; mo < 12; mo++) {
    for (let d = 0; d < DAYS_M[mo]; d++) {
      const doy = h / 24;
      const dayLen = 12 + 4.1 * Math.cos((doy - 172) * 2 * Math.PI / 365) * -1; // ~8-16 h na 45.5°N
      const rise = 12 - dayLen / 2, set = 12 + dayLen / 2;
      const cloud = CLOUD_M[mo] * (0.55 + 0.9 * rnd()); // dnevna naoblaka
      for (let k = 0; k < 24; k++) {
        let v = 0;
        if (k > rise && k < set) v = Math.sin(Math.PI * (k - rise) / dayLen) ** 1.3 * cloud;
        out[h] = v; sum += v; h++;
      }
    }
  }
  // normiraj na ciljni godišnji faktor iskorištenja, ograniči na 1
  const target = p.pvCF * H, s1 = target / sum;
  let sum2 = 0;
  for (let i = 0; i < H; i++) { out[i] = Math.min(1, out[i] * s1); sum2 += out[i]; }
  const s2 = target / sum2;
  for (let i = 0; i < H; i++) out[i] = Math.min(1, out[i] * s2) * p.pvMW;
  return out;
}

/* ---------- Vjetar (AR(1) uz zimsku pristranost — bura) ---------- */
/* Sezonski faktori vjetra, izmjereno iz ENTSO-E (HR), prosjek 2024.+2025.
   Zimski maksimum (bura) potvrđen, ali međugodišnja varijacija je velika
   (rujan: 1,17 u 2024. vs 0,58 u 2025.) — dvogodišnji prosjek je kompromis. */
const SEAS_WIND = [1.29,0.97,1.19,1.05,0.85,0.67,0.83,0.83,0.88,1.02,1.27,1.15];
function buildWind(p, rnd) {
  const out = new Array(H);
  let x = 0, sum = 0;
  for (let i = 0; i < H; i++) {
    x = 0.97 * x + 0.24 * (rnd() * 2 - 1);
    let v = SEAS_WIND[MOH[i]] * Math.max(0, 0.30 + x);
    out[i] = v; sum += v;
  }
  const target = p.windCF * H, s1 = target / sum;
  let sum2 = 0;
  for (let i = 0; i < H; i++) { out[i] = Math.min(0.95, out[i] * s1); sum2 += out[i]; }
  const s2 = target / sum2;
  for (let i = 0; i < H; i++) out[i] = Math.min(0.95, out[i] * s2) * p.windMW;
  return out;
}

/* ---------- Hidrologija (dotoci): proljetni maksimum, kasnoljetni minimum ---------- */
/* Sezonski faktori dotoka (protočne HE), izmjereno iz ENTSO-E (HR),
   prosjek 2024.+2025. Proljetni vrh je stvaran, ali blaži i pomaknut na
   svibanj; ljeto i jesen nisu tako suhi kao što je model pretpostavljao
   (kolovoz 0,71 vs 0,60), a prosinac je znatno slabiji (0,72 vs 1,05). */
const SEAS_HYD = [1.03,0.91,1.15,1.16,1.27,1.23,0.97,0.71,0.90,1.05,0.90,0.72];

function buildRoR(p, rnd) {
  const out = new Array(H);
  const baseCF = 0.375 * (p.hydrology / 100);
  let h = 0;
  for (let mo = 0; mo < 12; mo++) {
    for (let d = 0; d < DAYS_M[mo]; d++) {
      const noise = 1 + (rnd() - 0.5) * 0.15;
      const cf = Math.min(0.98, baseCF * SEAS_HYD[mo] * noise);
      for (let k = 0; k < 24; k++) out[h++] = cf * p.rorMW;
    }
  }
  return out;
}

/* ---------- Nuklearna (NE Krško — hrvatski udio) ---------- */
function buildNuclear(p) {
  const out = new Array(H).fill(p.nucMW);
  // godišnja raspoloživost kroz remont: dio nedostupnosti kao remont u travnju, ostatak ravnomjerno
  const unavail = 1 - p.nucAvail / 100;
  const outageH = Math.round(Math.min(unavail, 0.10) * H);   // do ~36 dana remonta
  const derate = 1 - Math.max(0, unavail - outageH / H) / (1 - outageH / H);
  for (let i = 0; i < H; i++) out[i] *= derate;
  const start = (31 + 28 + 31) * 24 + 24 * 7;                // travanj, 2. tjedan
  for (let i = start; i < start + outageH && i < H; i++) out[i] = 0;
  return out;
}

/* ---------- Akumulacijske HE: peak-shaving (optimalno) ili ravnomjerno ---------- */
function dispatchAccHydro(residual, p) {
  const gen = new Array(H).fill(0);
  const Pmax = p.accMW;
  const annualE = p.accMW * H * 0.27 * (p.hydrology / 100); // MWh godišnje pri zadanoj hidrologiji
  const wSum = SEAS_HYD.reduce((a, b, i) => a + b * DAYS_M[i], 0);
  let spill = 0, h0 = 0;
  for (let mo = 0; mo < 12; mo++) {
    const nH = DAYS_M[mo] * 24;
    const Em = annualE * (SEAS_HYD[mo] * DAYS_M[mo]) / wSum;
    const idx = [];
    for (let i = h0; i < h0 + nH; i++) idx.push(i);

    if (p.accStrategy === 'flat') {
      const tgt = Em / nH;
      let used = 0;
      for (const i of idx) {
        const g = Math.min(tgt, Pmax, Math.max(0, residual[i]));
        gen[i] = g; used += g;
      }
      spill += Em - used;
    } else {
      // binarno traženje praga T: Σ min(Pmax, r-T, r)⁺ = Em  → vršno rezanje
      const energyAt = (T) => {
        let s = 0;
        for (const i of idx) {
          const r = residual[i];
          if (r <= 0) continue;
          s += Math.min(Pmax, Math.max(0, r - T), r);
        }
        return s;
      };
      const maxUsable = energyAt(-1e9);
      if (maxUsable <= Em) {
        for (const i of idx) {
          const r = residual[i];
          gen[i] = r > 0 ? Math.min(Pmax, r) : 0;
        }
        spill += Em - maxUsable;
      } else {
        let lo = -Pmax, hi = 0;
        for (const i of idx) if (residual[i] > hi) hi = residual[i];
        for (let it = 0; it < 60; it++) {
          const mid = (lo + hi) / 2;
          if (energyAt(mid) > Em) lo = mid; else hi = mid;
        }
        for (const i of idx) {
          const r = residual[i];
          gen[i] = r > 0 ? Math.min(Pmax, Math.max(0, r - hi), r) : 0;
        }
      }
    }
    h0 += nH;
  }
  return { gen, spill };
}

/* ---------- Tržišna cijena ----------
   'historical': stvarna satna serija PRICES[godina] (price-data.js, 8760 h).
   'synthetic', ili godina bez serije: razina iz mktPrice, dnevni oblik iz
   odabranog cjenovnog režima. */
function buildPrice(p) {
  const series = (typeof PRICES !== 'undefined') ? PRICES[p.priceYear] : null;
  if (p.priceMode === 'historical' && series && series.length === H) return series;
  const shape = PRICE_REGIMES[p.priceRegime] || PRICE_REGIMES[2025];
  const price = new Array(H);
  for (let i = 0; i < H; i++) price[i] = p.mktPrice * shape[i % 24];
  return price;
}

/* ---------- Glavna simulacija ---------- */
function simulate(p) {
  const rnd = mulberry32(1000 + p.weatherYear * 7919);
  const load = buildLoad(p, rnd);
  const pv = buildSolar(p, rnd);
  const wind = buildWind(p, rnd);
  const ror = buildRoR(p, rnd);
  const nuc = buildNuclear(p);
  const bio = new Array(H).fill(p.bioMW * 0.85);   // BE-TO: must-run, raspoloživost 85 %

  // rezidual nakon must-run i varijabilnih OIE
  const res1 = new Array(H);
  for (let i = 0; i < H; i++) res1[i] = load[i] - nuc[i] - bio[i] - ror[i] - wind[i] - pv[i];

  const acc = dispatchAccHydro(res1, p);

  // marginalni troškovi (€/MWh_e)
  const mcGas = p.gasFuel / p.gasEff + (0.202 / p.gasEff) * p.co2Price + 2;
  const mcCoal = p.coalFuel / p.coalEff + (0.341 / p.coalEff) * p.co2Price + 3;
  const efGas = 0.202 / p.gasEff, efCoal = 0.341 / p.coalEff; // tCO2/MWh_e
  const loadMax = Math.max(...load);

  const gas = new Array(H).fill(0), coal = new Array(H).fill(0);
  const imp = new Array(H).fill(0), exp_ = new Array(H).fill(0);
  const ens = new Array(H).fill(0), curt = new Array(H).fill(0);
  const price = buildPrice(p);

  let cost = 0;
  for (let i = 0; i < H; i++) {
    let r = res1[i] - acc.gen[i];
    if (r > 1e-9) {
      // merit-order: uvoz / plin / ugljen po trošku u tom satu
      const opts = [
        [price[i], p.ntcMW, imp],
        [mcGas, p.gasMW, gas],
        [mcCoal, p.coalMW, coal],
      ].sort((a, b) => a[0] - b[0]);
      for (const [c, cap, arr] of opts) {
        if (r <= 1e-9) break;
        const g = Math.min(r, cap);
        arr[i] = g; cost += g * c; r -= g;
      }
      if (r > 1e-9) ens[i] = r;
    } else if (r < -1e-9) {
      const surplus = -r;
      // uz negativnu cijenu izvoz bi PLAĆAO preuzimanje — racionalno je
      // zaustaviti OIE (besplatno), pa se tada ne izvozi
      if (price[i] > 0) {
        exp_[i] = Math.min(surplus, p.ntcMW);
        cost -= exp_[i] * price[i] * 0.85;        // izvozni prihod (85 % tržišne cijene)
      }
      curt[i] = surplus - exp_[i];
    }
  }

  // varijabilni troškovi domaće proizvodnje bez goriva na tržištu
  const mcNuc = 10, mcHyd = 3, mcRes = 1, mcBio = 55;
  let eNuc = 0, eBio = 0, eRor = 0, eAcc = 0, eW = 0, ePv = 0, eGas = 0, eCoal = 0,
      eImp = 0, eExp = 0, eEns = 0, eCurt = 0, ensH = 0, maxImp = 0;
  // capture: proizvodnjom ponderirana cijena po izvoru (VALCOE logika —
  // vrijedi ono ŠTO proizvedeš u satima KAD proizvodiš)
  let capPvN = 0, capWN = 0, capLN = 0;
  for (let i = 0; i < H; i++) {
    eNuc += nuc[i]; eBio += bio[i]; eRor += ror[i]; eAcc += acc.gen[i]; eW += wind[i]; ePv += pv[i];
    eGas += gas[i]; eCoal += coal[i]; eImp += imp[i]; eExp += exp_[i];
    eEns += ens[i]; eCurt += curt[i];
    capPvN += pv[i] * price[i]; capWN += wind[i] * price[i]; capLN += load[i] * price[i];
    if (ens[i] > 1e-6) ensH++;
    if (imp[i] > maxImp) maxImp = imp[i];
  }
  const rawPv = ePv, rawW = eW;
  // OIE višak umanjuje stvarnu proizvodnju vjetra/sunca proporcionalno
  const resGen = eW + ePv;
  const cw = resGen > 0 ? eCurt * (eW / resGen) : 0;
  eW -= cw; ePv -= (eCurt - cw);

  cost += eNuc * mcNuc + eBio * mcBio + (eRor + eAcc) * mcHyd + (eW + ePv) * mcRes;
  const fixed = annualFixedCost(p);
  const co2 = (eGas * efGas + eCoal * efCoal) / 1e6;           // Mt
  const demand = load.reduce((a, b) => a + b, 0);

  return {
    hourly: { load, nuc, bio, ror, wind, pv, acc: acc.gen, gas, coal, imp, exp: exp_, ens, curt, price },
    kpi: {
      demandTWh: demand / 1e6,
      peakMW: loadMax,
      mix: { nuc: eNuc/1e6, bio: eBio/1e6, ror: eRor/1e6, acc: eAcc/1e6, wind: eW/1e6, pv: ePv/1e6,
             gas: eGas/1e6, coal: eCoal/1e6, imp: eImp/1e6 },
      exportTWh: eExp / 1e6,
      importShare: eImp / demand,
      domesticShare: 1 - eImp / demand,
      costVarMEur: cost / 1e6,
      costFixMEur: fixed / 1e6,
      costMEur: (cost + fixed) / 1e6,
      avgCost: (cost + fixed) / demand,
      avgCostVar: cost / demand,
      co2Mt: co2,
      ensGWh: eEns / 1e3, ensHours: ensH,
      curtGWh: eCurt / 1e3,
      spillGWh: acc.spill / 1e3,
      maxImportMW: maxImp,
      mcGas, mcCoal,
      avgPrice: price.reduce((a, b) => a + b, 0) / H,
      capture: {
        avg: capLN / demand,
        pv: rawPv > 0 ? capPvN / rawPv : 0,
        pvPct: rawPv > 0 ? 100 * (capPvN / rawPv) / (capLN / demand) : 0,
        wind: rawW > 0 ? capWN / rawW : 0,
        windPct: rawW > 0 ? 100 * (capWN / rawW) / (capLN / demand) : 0,
      },
    },
  };
}

const DEFAULTS = {
  demandTWh: 18.5,
  nucMW: 348, nucAvail: 90,
  // rorMW: zbroj stvarnih protočnih HE (Varaždin, Čakovec, Dubrava, Rijeka,
  // Gojak, Lešće, Miljacka, Golubić, Jaruga, Ozalj, Zavrelje + male) ≈ 430 MW.
  // Ranijih 850 MW davalo je 2,8 TWh godišnje, dok ENTSO-E mjeri 1,4-1,8.
  rorMW: 430, accMW: 1350, hydrology: 100,
  windMW: 1300, windCF: 0.26,
  pvMW: 1100, pvCF: 0.135,
  gasMW: 800, gasEff: 0.50, gasFuel: 35,
  coalMW: 210, coalEff: 0.32, coalFuel: 12,
  bioMW: 6,                                   // BE-TO Osijek 3 MW + BE-TO Sisak 3 MW
  co2Price: 75,
  ntcMW: 2500, mktPrice: 90,
  priceRegime: '2025',
  priceMode: 'historical', priceYear: '2026',
  accStrategy: 'peak',
  weatherYear: 1,
};

if (typeof module !== 'undefined') module.exports = { simulate, DEFAULTS, FIN, WACC, annualFixedCost, PRICE_REGIMES };
