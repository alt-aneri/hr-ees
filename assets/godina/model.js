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

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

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

/* ---------- Krivulja opterećenja ---------- */
// sezonski faktori (siječanj..prosinac): zimski vrh, sekundarni ljetni (klimatizacija)
const SEAS_LOAD = [1.19,1.14,1.04,0.95,0.90,0.97,1.06,1.05,0.93,0.96,1.07,1.17];
// dnevni profili (0-23h): zimski (večernji vrh) i ljetni (podnevni)
const DIU_W = [0.78,0.74,0.72,0.71,0.72,0.78,0.90,1.02,1.08,1.10,1.10,1.09,1.06,1.03,1.02,1.04,1.10,1.20,1.24,1.22,1.15,1.05,0.94,0.84];
const DIU_S = [0.76,0.72,0.70,0.69,0.70,0.74,0.85,0.98,1.06,1.12,1.16,1.18,1.18,1.16,1.13,1.10,1.08,1.06,1.05,1.05,1.03,0.96,0.88,0.80];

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
const CLOUD_M = [0.55,0.62,0.72,0.80,0.88,0.95,1.00,0.97,0.85,0.70,0.55,0.50];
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
const SEAS_WIND = [1.30,1.25,1.15,1.00,0.85,0.75,0.72,0.75,0.90,1.05,1.20,1.32];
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
const SEAS_HYD = [0.95,1.00,1.25,1.40,1.30,1.05,0.75,0.60,0.65,0.90,1.10,1.05];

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

/* ---------- Tržišna cijena: povijesna serija ili sintetski fallback ----------
   Povijesne satne serije (PRICES[godina] → Float64Array/Array duljine 8760,
   resampled iz 15-min na satne prosjeke od listopada 2025 nadalje) ubrizgavaju
   se izvana preko globalnog PRICES objekta (price-data.js). Ako serija za
   odabranu godinu ne postoji, pada natrag na sintetsku formulu moduliranu
   opterećenjem — korisno za hipotetske/buduće scenarije izvan 2018-2026. */
function buildPrice(p, load, loadMin, loadMax) {
  const series = (typeof PRICES !== 'undefined') ? PRICES[p.priceYear] : null;
  if (p.priceMode === 'historical' && series && series.length === H) {
    return series;
  }
  const price = new Array(H);
  for (let i = 0; i < H; i++) {
    const ln = (load[i] - loadMin) / (loadMax - loadMin);
    price[i] = p.mktPrice * (0.70 + 0.60 * ln);
  }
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
  const loadMax = Math.max(...load), loadMin = Math.min(...load);

  const gas = new Array(H).fill(0), coal = new Array(H).fill(0);
  const imp = new Array(H).fill(0), exp_ = new Array(H).fill(0);
  const ens = new Array(H).fill(0), curt = new Array(H).fill(0);
  const price = buildPrice(p, load, loadMin, loadMax);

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
      exp_[i] = Math.min(surplus, p.ntcMW);
      cost -= exp_[i] * price[i] * 0.85;          // izvozni prihod (85 % tržišne cijene)
      curt[i] = surplus - exp_[i];
    }
  }

  // varijabilni troškovi domaće proizvodnje bez goriva na tržištu
  const mcNuc = 10, mcHyd = 3, mcRes = 1, mcBio = 55;
  let eNuc = 0, eBio = 0, eRor = 0, eAcc = 0, eW = 0, ePv = 0, eGas = 0, eCoal = 0,
      eImp = 0, eExp = 0, eEns = 0, eCurt = 0, ensH = 0, maxImp = 0;
  for (let i = 0; i < H; i++) {
    eNuc += nuc[i]; eBio += bio[i]; eRor += ror[i]; eAcc += acc.gen[i]; eW += wind[i]; ePv += pv[i];
    eGas += gas[i]; eCoal += coal[i]; eImp += imp[i]; eExp += exp_[i];
    eEns += ens[i]; eCurt += curt[i];
    if (ens[i] > 1e-6) ensH++;
    if (imp[i] > maxImp) maxImp = imp[i];
  }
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
      avgPrice: price.reduce((a,b)=>a+b,0) / H,
    },
  };
}

const DEFAULTS = {
  demandTWh: 18.5,
  nucMW: 348, nucAvail: 90,
  rorMW: 850, accMW: 1350, hydrology: 100,
  windMW: 1300, windCF: 0.26,
  pvMW: 1100, pvCF: 0.135,
  gasMW: 800, gasEff: 0.50, gasFuel: 35,
  coalMW: 210, coalEff: 0.32, coalFuel: 12,
  bioMW: 6,                                   // BE-TO Osijek 3 MW + BE-TO Sisak 3 MW
  co2Price: 75,
  ntcMW: 2500, mktPrice: 90,
  accStrategy: 'peak',
  weatherYear: 1,
  priceMode: 'historical', priceYear: '2026',
};

if (typeof module !== 'undefined') module.exports = { simulate, DEFAULTS, FIN, WACC, annualFixedCost };
