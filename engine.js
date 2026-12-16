// src/lib/rng.ts
function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const normal = (sd = 1) => {
    const u = Math.max(next(), 1e-9);
    const v = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * sd;
  };
  const pick = (xs) => xs[Math.floor(next() * xs.length)];
  const weighted = (xs, w) => {
    const total = w.reduce((s, x) => s + x, 0);
    let r = next() * total;
    for (let i = 0; i < xs.length; i++) {
      r -= w[i];
      if (r <= 0) return xs[i];
    }
    return xs[xs.length - 1];
  };
  return { next, normal, pick, weighted };
}

// src/lib/sim.ts
var TUNING = {
  base: 22.5,
  // puntos de un equipo promedio contra una defensa promedio
  slopeOff: 4.3,
  // puntos que suma cada desviación de ataque
  slopeDef: 2.8,
  // puntos que quita cada desviación de defensa (pesa menos: las estrellas anotan)
  home: 1.2,
  // ventaja de local
  form: 0.5,
  // qué tanto cambia un equipo de un partido a otro (sorpresas)
  amp: 1,
  // las estrellas juntas rinden un poco más que la suma
  backup: 62,
  // rating del suplente cuando alguien se lesiona
  center: 78,
  // rating que equivale a un equipo promedio de hoy
  legend: 0.55,
  // qué tanto pesan los resultados reales de las leyendas (1 = tal cual)
  toBase: 0.11,
  // probabilidad base de perder el balón en un drive
  toDef: 0.03,
  // cuánto sube por cada desviación de la defensa rival
  toQb: 0.02,
  // cuánto baja por cada desviación del QB propio
  star: 1,
  // bono extra para equipos muy por encima del promedio (hace que los de 99 dominen)
  finalBoost: 2.5
  // fuerza extra de la leyenda #1 SOLO en el Gran Juego (lo hace más difícil de ganar)
};
var OFF_W = {
  QB: 0.32,
  OL: 0.18,
  RB: 0.12,
  WR1: 0.125,
  WR2: 0.125,
  TE: 0.13
};
var INJ_P = {
  QB: 0.016,
  RB: 0.034,
  WR1: 0.024,
  WR2: 0.024,
  TE: 0.024,
  K: 4e-3
};
var USER = "YOU";
var z = (r) => (r - TUNING.center) / 9;
var sum = (x) => x.reduce((s, v) => s + v, 0);
var ri = (rng, a, b) => a + Math.floor(rng.next() * (b - a + 1));
function split(rng, total, n) {
  if (n <= 0) return [];
  const w = Array.from({ length: n }, () => 0.3 + rng.next());
  const sw = w.reduce((a, b) => a + b, 0);
  const parts = w.map((x) => Math.floor(x / sw * total));
  parts[0] += total - parts.reduce((a, b) => a + b, 0);
  return parts;
}
var TARGETS = ["WR1", "WR2", "TE", "RB"];
var TARGET_BASE = [1, 0.85, 0.7, 0.3];
var say = (rng, opts) => opts[Math.floor(rng.next() * opts.length)];
function narrate(rng, s, result, qbz, rbz, fgDist, xpMiss) {
  const n = (k, fallback) => s.names[k] ?? fallback;
  const qb = n("QB", "el QB");
  const passShare = Math.min(0.8, Math.max(0.42, 0.62 + 0.07 * (qbz - rbz)));
  const box = {};
  const st = (slot) => box[slot] ??= {};
  const inc = (slot, k, v) => {
    if (!slot) return;
    const o = st(slot);
    if (k === "rlong" || k === "reclong" || k === "flong") o[k] = Math.max(o[k] ?? 0, v);
    else o[k] = (o[k] ?? 0) + v;
  };
  const pickTarget = () => rng.weighted(
    [...TARGETS, null],
    [...TARGETS.map((t, i) => TARGET_BASE[i] * Math.exp(((s.ratings[t] ?? 75) - 75) / 20)), 0.9]
  );
  const pickTd = () => {
    const t = pickTarget();
    return t ?? "WR2";
  };
  const cmpPct = Math.min(0.78, Math.max(0.5, 0.62 + 0.02 * qbz));
  const passing = (yds, td) => {
    const rest = Math.max(0, yds - (td?.y ?? 0));
    const c = rest > 0 ? Math.max(1, Math.round(rest / (8 + rng.next() * 6))) : 0;
    const parts = split(rng, rest, c);
    for (const y of parts) {
      const to = pickTarget();
      inc("QB", "att", 1);
      inc("QB", "cmp", 1);
      inc("QB", "pyd", y);
      inc(to, "tgt", 1);
      inc(to, "rec", 1);
      inc(to, "recyd", y);
      inc(to, "reclong", y);
    }
    if (td) {
      inc("QB", "att", 1);
      inc("QB", "cmp", 1);
      inc("QB", "pyd", td.y);
      inc("QB", "ptd", 1);
      inc(td.to, "tgt", 1);
      inc(td.to, "rec", 1);
      inc(td.to, "recyd", td.y);
      inc(td.to, "rectd", 1);
      inc(td.to, "reclong", td.y);
    }
    const totalC = c + (td ? 1 : 0);
    const misses = Math.round(totalC * (1 - cmpPct) / cmpPct + (rng.next() - 0.5));
    for (let i = 0; i < Math.max(0, misses); i++) {
      inc("QB", "att", 1);
      inc(pickTarget(), "tgt", 1);
    }
  };
  const rushing = (yds, td) => {
    const rest = Math.max(0, yds - (td?.y ?? 0));
    const c = rest > 0 ? Math.max(1, Math.round(rest / (3.6 + 0.4 * rbz + rng.next() * 1.5))) : 0;
    for (const y of split(rng, rest, c)) {
      const u = rng.next();
      const who = u < 0.66 ? "RB" : u < 0.77 ? "QB" : null;
      inc(who, "car", 1);
      inc(who, "ryd", y);
      inc(who, "rlong", y);
    }
    if (td) {
      inc(td.who, "car", 1);
      inc(td.who, "ryd", td.y);
      inc(td.who, "rtd", 1);
      inc(td.who, "rlong", td.y);
    }
  };
  const moveBall = (yds) => {
    const p = Math.round(yds * passShare);
    passing(p);
    rushing(yds - p);
    return { passYds: p, rushYds: yds - p };
  };
  switch (result) {
    case "TD": {
      const yds = ri(rng, 30, 80);
      if (rng.next() < passShare) {
        const to = pickTd();
        const y2 = ri(rng, 3, 48);
        const p = Math.max(y2, Math.round(yds * 0.72));
        passing(p, { to, y: y2 });
        rushing(yds - p);
        return {
          yds,
          passYds: p,
          rushYds: yds - p,
          box,
          text: say(rng, [
            `\xA1TOUCHDOWN! ${qb} la pone en las manos de ${n(to, "su receptor")}, ${y2} yardas`,
            `\xA1Anotaaaci\xF3n! Pase de ${y2} yardas de ${qb} para ${n(to, "su receptor")}`,
            `\xA1TOUCHDOWN! ${n(to, "El receptor")} atrapa el env\xEDo de ${qb} y entra, ${y2} yardas`,
            y2 >= 30 ? `\xA1BOMBAZO! ${qb} la manda larga y ${n(to, "su receptor")} se va solo, ${y2} yardas` : `\xA1TOUCHDOWN! Pase corto de ${qb} y ${n(to, "su receptor")} se mete, ${y2} yardas`
          ]) + (xpMiss ? " (\xA1falla el punto extra!)" : "")
        };
      }
      const y = ri(rng, 1, 22);
      const who = rng.next() < 0.88 ? "RB" : "QB";
      const r = Math.max(y, Math.round(yds * 0.55));
      passing(yds - r);
      rushing(r, { who, y });
      return {
        yds,
        passYds: yds - r,
        rushYds: r,
        box,
        text: (who === "RB" ? say(rng, [
          `\xA1TOUCHDOWN! ${n("RB", "El corredor")} se mete a la zona de anotaci\xF3n desde la ${y}`,
          `\xA1Anotaaaci\xF3n! ${n("RB", "El corredor")} rompe tacleadas y entra, ${y} yardas`,
          y >= 15 ? `\xA1Se va, se va, se fue! ${n("RB", "El corredor")}, ${y} yardas para anotar` : `\xA1TOUCHDOWN! ${n("RB", "El corredor")} empuja y cruza, ${y} yardas`
        ]) : `\xA1TOUCHDOWN! ${qb} se la queda y entra corriendo, ${y} yardas`) + (xpMiss ? " (\xA1falla el punto extra!)" : "")
      };
    }
    case "FG":
    case "FGX": {
      const yds = Math.max(5, 100 - fgDist - 17 - ri(rng, 15, 35));
      const k = n("K", "el pateador");
      const m = moveBall(yds);
      inc("K", "fga", 1);
      if (result === "FG") {
        inc("K", "fgm", 1);
        inc("K", "flong", fgDist);
      }
      return {
        yds,
        ...m,
        box,
        text: result === "FG" ? fgDist >= 50 ? `\xA1Qu\xE9 patada! ${k} la mete de ${fgDist} yardas` : say(rng, [`\xA1Adentro! Gol de campo de ${k}, ${fgDist} yardas`, `${k} no falla: gol de campo de ${fgDist} yardas`]) : say(rng, [`\xA1Abierta! ${k} falla de ${fgDist} yardas`, `\xA1No entra! ${k} falla el gol de campo de ${fgDist}`])
      };
    }
    case "INT": {
      const yds = ri(rng, 0, 40);
      const m = moveBall(yds);
      inc("QB", "att", 1);
      inc("QB", "int", 1);
      return { yds, ...m, box, text: say(rng, [`\xA1INTERCEPTADO! Le roban el pase a ${qb}`, `\xA1Se la roban! ${qb} lanza y la defensa intercepta`, `\xA1INTERCEPCI\xD3N! Mal pase de ${qb}`]) };
    }
    case "FUM": {
      const yds = ri(rng, 0, 35);
      const m = moveBall(yds);
      inc("RB", "car", 1);
      return { yds, ...m, box, text: say(rng, [`\xA1Bal\xF3n suelto! ${n("RB", "El corredor")} la pierde y la defensa la recupera`, `\xA1FUMBLE! Se le cae a ${n("RB", "el corredor")}`]) };
    }
    case "DOWNS": {
      const yds = ri(rng, 15, 50);
      return { yds, ...moveBall(yds), box, text: say(rng, ["\xA1Los paran en cuarta oportunidad!", "Se la juegan en cuarta y no llegan"]) };
    }
    default: {
      const yds = ri(rng, 0, 35);
      return {
        yds,
        ...moveBall(yds),
        box,
        text: yds < 10 ? say(rng, ["Tres y fuera, a despejar", "La defensa no deja nada: tres y fuera"]) : say(rng, [`Avanzan ${yds} yardas pero tienen que despejar`, `Buena serie de ${yds} yardas que termina en despeje`])
      };
    }
  }
}
function playGame(rng, A, B, homeSign, allowTie = false) {
  const T = TUNING;
  const formA = rng.normal(T.form);
  const formB = rng.normal(T.form);
  const expA = Math.max(6, T.base + T.slopeOff * (A.str.off + formA) - T.slopeDef * (B.str.def - formB * 0.6) + T.home * homeSign);
  const expB = Math.max(6, T.base + T.slopeOff * (B.str.off + formB) - T.slopeDef * (A.str.def - formA * 0.6) - T.home * homeSign);
  const nDrives = 10 + Math.floor(rng.next() * 3);
  const a = [0, 0, 0, 0];
  const b = [0, 0, 0, 0];
  const drives = [];
  let aFg = 0;
  let aTd = 0;
  const probs = (exp, me, them) => {
    const m = exp / T.base;
    return {
      td: Math.min(0.62, Math.max(0.02, 0.215 * Math.pow(m, 1.25))),
      fga: Math.min(0.3, Math.max(0.06, 0.17 * Math.pow(m, 0.4))),
      fgMake: Math.min(0.97, Math.max(0.6, 0.82 + 0.035 * me.str.k)),
      to: Math.min(0.3, Math.max(0.03, T.toBase + T.toDef * them.str.def - T.toQb * z(me.ratings.QB ?? 75)))
    };
  };
  const pa = probs(expA, A, B);
  const pb = probs(expB, B, A);
  const drive = (q, sideIdx) => {
    const s = sideIdx === 0 ? A : B;
    const p = sideIdx === 0 ? pa : pb;
    const r = rng.next();
    let result;
    let pts = 0;
    let xpMiss = false;
    const fgDist = 20 + Math.round(Math.pow(rng.next(), 1.3) * 34);
    if (r < p.td) {
      result = "TD";
      xpMiss = rng.next() > 0.955;
      pts = xpMiss ? 6 : 7;
    } else if (r < p.td + p.fga) {
      const make = Math.min(0.98, p.fgMake + (40 - fgDist) * 8e-3);
      result = rng.next() < make ? "FG" : "FGX";
      pts = result === "FG" ? 3 : 0;
    } else {
      const u = rng.next();
      result = u < p.to * 0.62 ? "INT" : u < p.to ? "FUM" : u < p.to + 0.05 ? "DOWNS" : "PUNT";
    }
    const n = narrate(rng, s, result, z(s.ratings.QB ?? 75), z(s.ratings.RB ?? 75), fgDist, xpMiss);
    drives.push({ q, side: sideIdx, result, pts, ...n });
    if (sideIdx === 0) {
      if (result === "TD") aTd++;
      if (result === "FG") aFg++;
    }
    return pts;
  };
  const aFirst = rng.next() < 0.5;
  for (let i = 0; i < nDrives; i++) {
    const q = Math.floor(i * 4 / nDrives);
    if (aFirst) {
      a[q] += drive(q, 0);
      b[q] += drive(q, 1);
    } else {
      b[q] += drive(q, 1);
      a[q] += drive(q, 0);
    }
  }
  let ot = false;
  if (sum(a) === sum(b)) {
    ot = true;
    a.push(0);
    b.push(0);
    const otFirst = rng.next() < 0.5;
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 === otFirst ? 0 : 1;
      const pts = drive(4, side);
      if (side === 0) a[4] += pts;
      else b[4] += pts;
      if (pts > 0) break;
    }
    if (sum(a) === sum(b) && !allowTie) {
      const side = rng.next() < 0.5 ? 0 : 1;
      const s = side === 0 ? A : B;
      const d = 20 + ri(rng, 10, 30);
      drives.push({ q: 4, side, result: "FG", pts: 3, yds: 40, passYds: 25, rushYds: 15, box: { K: { fga: 1, fgm: 1, flong: d } }, text: `\xA1SE ACAB\xD3! ${s.names.K ?? "El pateador"} la mete de ${d} yardas en tiempo extra` });
      if (side === 0) {
        a[4] += 3;
        aFg++;
      } else b[4] += 3;
    }
  }
  return { a, b, ot, aFg, aTd, drives };
}
function teamStrength(lineup, out = /* @__PURE__ */ new Set()) {
  const r = (s) => {
    const p = lineup[s];
    if (!p) return TUNING.backup;
    return out.has(s) ? Math.min(p.rating, TUNING.backup) : p.rating;
  };
  let off = 0;
  let offR = 0;
  for (const [s, w] of Object.entries(OFF_W)) {
    off += w * z(r(s));
    offR += w * r(s);
  }
  off *= TUNING.amp;
  let def = z(r("DEF"));
  if (TUNING.star) {
    off += TUNING.star * Math.max(0, off - 1.2) ** 2;
    def += TUNING.star * Math.max(0, def - 1.2) ** 2;
  }
  const ovr = Math.round(offR * 0.62 + r("DEF") * 0.33 + r("K") * 0.05);
  return { off, def, k: z(r("K")), ovr };
}
function lineupSide(lineup, out = /* @__PURE__ */ new Set()) {
  const names = {};
  const ratings = {};
  for (const [s, p] of Object.entries(lineup)) {
    names[s] = out.has(s) ? `el suplente` : p.name;
    ratings[s] = out.has(s) ? Math.min(p.rating, TUNING.backup) : p.rating;
  }
  return { str: teamStrength(lineup, out), names, ratings };
}
function legendLineup(data, lg) {
  const fr = lg.key.split("-")[0];
  const colors = data.franchises[fr]?.c ?? ["#444", "#999"];
  const out = {};
  for (const [slot, v] of Object.entries(lg.lineup)) {
    const unit = slot === "OL" || slot === "DEF";
    const name = unit ? `${slot === "OL" ? "L\xEDnea ofensiva" : "Defensa"} de ${lg.city} ${lg.year}` : String(v[0]);
    const rating = Number(unit ? v[0] : v[1]);
    const line = String(unit ? v[1] : v[2]);
    out[slot] = { slot, name, rating, year: lg.year, line, poolKey: lg.key, city: lg.city, decade: Math.floor(lg.year / 10) * 10, colors };
  }
  return out;
}
function fallbackLegends(data) {
  const picks = [
    ["MIA-1970", "Miami", 1972],
    ["CHI-1980", "Chicago", 1985],
    ["SF-1980", "San Francisco", 1989],
    ["NE-2000", "Nueva Inglaterra", 2007]
  ];
  return picks.filter(([k]) => data.pools[k]).map(([k, city, year], i) => {
    const p = data.pools[k];
    const best = (pos, n = 0) => {
      const x = p.p.filter((r) => r[1] === pos).sort((a, b) => b[2] - a[2])[n];
      return x ? [x[0], x[2], x[4]] : ["Suplente", 70, "\u2014"];
    };
    return {
      key: k,
      city,
      year,
      rank: i + 1,
      lineup: {
        QB: best("QB"),
        RB: best("RB"),
        WR1: best("WR"),
        WR2: best("WR", 1),
        TE: best("TE"),
        K: best("K"),
        OL: p.ol ? [p.ol[0], p.ol[2]] : [70, "\u2014"],
        DEF: p.df ? [p.df[0], p.df[2]] : [70, "\u2014"]
      }
    };
  });
}
function legendSide(data, lg) {
  const side = lineupSide(legendLineup(data, lg));
  if (lg.team) {
    side.str = { ...side.str, off: Math.max(side.str.off, lg.team[0] * TUNING.legend), def: Math.max(side.str.def, lg.team[1] * TUNING.legend) };
  }
  return side;
}
function getLegends(data) {
  const l = data.legends?.length ? data.legends : fallbackLegends(data);
  return [...l].sort((a, b) => a.rank - b.rank);
}
var ROUND_NAMES = ["Ronda de comodines", "Ronda divisional", "Final de conferencia", "El Gran Juego"];
function simulateRun(data, lineup, seed) {
  const rng = makeRng(seed);
  const keys = Object.keys(data.franchises);
  const replaced = rng.pick(keys);
  const fr = data.franchises[replaced];
  const teams = {};
  for (const k of keys) {
    const key = k === replaced ? USER : k;
    teams[key] = { key, w: 0, l: 0, pf: 0, pa: 0, conf: data.franchises[k].conf, div: data.franchises[k].div };
  }
  const leagueSide = (key) => {
    const [o, d] = data.league.teams[key];
    return { str: { off: o, def: d, k: 0 }, names: {}, ratings: {} };
  };
  const injuredUntil = {};
  const injuries = [];
  let userGameIdx = 0;
  const outNow = () => new Set(Object.keys(injuredUntil).filter((s) => (injuredUntil[s] ?? 0) > userGameIdx));
  const rollInjuries = (week) => {
    const got = [];
    for (const [s, p] of Object.entries(INJ_P)) {
      const pl = lineup[s];
      if (!pl || (injuredUntil[s] ?? 0) > userGameIdx) continue;
      if (rng.next() < p) {
        const r = rng.next();
        const games2 = r < 0.6 ? 1 + Math.floor(rng.next() * 3) : r < 0.9 ? 4 + Math.floor(rng.next() * 5) : 99;
        injuredUntil[s] = userGameIdx + 1 + games2;
        const inj = { week, slot: s, name: pl.name, games: games2 };
        got.push(inj);
        injuries.push(inj);
      }
    }
    return got;
  };
  const stats = {};
  for (const s of ["QB", "RB", "WR1", "WR2", "TE", "K"]) {
    const p = lineup[s];
    if (p)
      stats[s] = { slot: s, name: p.name, games: 0, passYds: 0, passTd: 0, ints: 0, rushYds: 0, rushTd: 0, rec: 0, recYds: 0, recTd: 0, fgm: 0 };
  }
  const boxScore = (_pts, sc, out) => {
    const plays = (s) => !!stats[s] && !out.has(s);
    for (const s of Object.keys(stats)) if (plays(s)) stats[s].games++;
    for (const d of sc.drives) {
      if (d.side !== 0) continue;
      for (const [slot, b] of Object.entries(d.box)) {
        if (!plays(slot)) continue;
        const t = stats[slot];
        t.passYds += b.pyd ?? 0;
        t.passTd += b.ptd ?? 0;
        t.ints += b.int ?? 0;
        t.rushYds += b.ryd ?? 0;
        t.rushTd += b.rtd ?? 0;
        t.rec += b.rec ?? 0;
        t.recYds += b.recyd ?? 0;
        t.recTd += b.rectd ?? 0;
        t.fgm += b.fgm ?? 0;
      }
    }
  };
  const playUser = (opp, homeSign, week, label, countStats) => {
    const injNow = week > 1 ? rollInjuries(week) : [];
    const out = outNow();
    const sc = playGame(rng, lineupSide(lineup, out), opp.side, homeSign);
    const pf = sum(sc.a);
    const pa = sum(sc.b);
    if (countStats) boxScore(pf, sc, out);
    userGameIdx++;
    return {
      week,
      label,
      opp: opp.key,
      oppName: opp.name,
      oppColors: opp.colors,
      oppRank: opp.rank,
      oppLineup: opp.lineup,
      oppStr: opp.lineup ? opp.side.str : void 0,
      home: homeSign === 0 ? null : homeSign > 0,
      pf,
      pa,
      quarters: [sc.a, sc.b],
      ot: sc.ot,
      win: pf > pa,
      injuries: injNow,
      out: [...out],
      drives: sc.drives
    };
  };
  const season = [];
  const games = [...data.league.games].sort((x, y) => x[0] - y[0]);
  for (const [week, away0, home0] of games) {
    const away = away0 === replaced ? USER : away0;
    const home = home0 === replaced ? USER : home0;
    let hs;
    let as;
    if (home === USER || away === USER) {
      const userHome = home === USER;
      const oppKey = userHome ? away : home;
      const g = playUser(
        { key: oppKey, name: data.league.labels[oppKey] ?? oppKey, colors: data.franchises[oppKey].c, side: leagueSide(oppKey) },
        userHome ? 1 : -1,
        week,
        `Semana ${week}`,
        true
      );
      season.push(g);
      hs = userHome ? g.pf : g.pa;
      as = userHome ? g.pa : g.pf;
    } else {
      const sc = playGame(rng, leagueSide(home), leagueSide(away), 1);
      hs = sum(sc.a);
      as = sum(sc.b);
    }
    const H = teams[home];
    const Aw = teams[away];
    H.pf += hs;
    H.pa += as;
    Aw.pf += as;
    Aw.pa += hs;
    if (hs > as) {
      H.w++;
      Aw.l++;
    } else {
      Aw.w++;
      H.l++;
    }
  }
  const tiebreak = {};
  for (const k of Object.keys(teams)) tiebreak[k] = rng.next();
  const better = (x, y) => y.w - x.w || y.pf - y.pa - (x.pf - x.pa) || tiebreak[y.key] - tiebreak[x.key];
  const rows = Object.values(teams);
  const me = teams[USER];
  const ct = rows.filter((t) => t.conf === me.conf);
  const divs = [...new Set(ct.map((t) => t.div))];
  const winners = divs.map((d) => ct.filter((t) => t.div === d).sort(better)[0]).sort(better);
  const rest = ct.filter((t) => !winners.includes(t)).sort(better);
  const seeds = [...winners, ...rest.slice(0, 3)].map((t) => t.key);
  const divRank = ct.filter((t) => t.div === me.div).sort(better).findIndex((t) => t.key === USER) + 1;
  const seedIdx = seeds.indexOf(USER);
  const offRank = [...rows].sort((x, y) => y.pf - x.pf).findIndex((t) => t.key === USER) + 1;
  const defRank = [...rows].sort((x, y) => x.pa - y.pa).findIndex((t) => t.key === USER) + 1;
  const legends = getLegends(data);
  const playoffs = [];
  let playoffWins = 0;
  let stage = seedIdx >= 0 ? "wc" : "none";
  if (seedIdx >= 0) {
    const bye = seedIdx === 0;
    if (bye) {
      playoffs.push("bye");
      stage = "div";
    }
    const ladder = legends.slice(0, 4).reverse().slice(bye ? 1 : 0);
    const stages = ["div", "conf", "final", "champ"];
    for (let i = 0; i < ladder.length; i++) {
      const round = 4 - ladder.length + i;
      const lg = ladder[i];
      const lu = legendLineup(data, lg);
      const homeSign = round === 3 ? 0 : seedIdx <= 3 ? 1 : -1;
      const side = legendSide(data, lg);
      if (round === 3) side.str = { ...side.str, off: side.str.off + TUNING.finalBoost, def: side.str.def + TUNING.finalBoost };
      const g = playUser(
        { key: lg.key, name: `${lg.city} ${lg.year}`, colors: data.franchises[lg.key.split("-")[0]]?.c ?? ["#444", "#999"], side, rank: lg.rank, lineup: lu },
        homeSign,
        19 + round,
        ROUND_NAMES[round],
        false
      );
      playoffs.push(g);
      if (!g.win) break;
      playoffWins++;
      stage = stages[round];
    }
  }
  const wins = me.w + playoffWins;
  const played = playoffs.filter((g) => g !== "bye");
  const pfTotal = me.pf + played.reduce((s, g) => s + g.pf, 0);
  const paTotal = me.pa + played.reduce((s, g) => s + g.pa, 0);
  const pd = Math.max(-99999, Math.min(99999, pfTotal - paTotal));
  const score = wins * 1e6 + (stage === "champ" ? 5e5 : 0) + 1e5 + pd;
  const st = teamStrength(lineup);
  return {
    seed,
    replaced,
    conf: fr.conf,
    div: fr.div,
    team: { off: st.off, def: st.def, ovr: st.ovr },
    season,
    wins: me.w,
    losses: me.l,
    pf: me.pf,
    pa: me.pa,
    offRank,
    defRank,
    divRank,
    playoffSeed: seedIdx >= 0 ? seedIdx + 1 : null,
    standings: rows,
    injuries,
    stats: Object.values(stats),
    playoffs,
    playoffWins,
    stage,
    score,
    pfTotal,
    paTotal
  };
}
function totalRecord(r) {
  const pl = r.playoffs.filter((g) => g !== "bye");
  const w = r.wins + pl.filter((g) => g.win).length;
  const l = r.losses + pl.filter((g) => !g.win).length;
  return { w, l };
}

// src/config.ts
var DECADE_WEIGHT = {
  1960: 3,
  // solo históricos, sale poco
  1970: 16.2,
  1980: 16.2,
  1990: 16.2,
  2e3: 16.2,
  2010: 16.2,
  2020: 16
};

// src/lib/types.ts
var SLOTS = ["QB", "RB", "WR1", "WR2", "TE", "OL", "DEF", "K"];

// src/lib/draft.ts
var SLOTS_FOR = {
  QB: ["QB"],
  RB: ["RB"],
  WR: ["WR1", "WR2"],
  TE: ["TE"],
  K: ["K"],
  OL: ["OL"],
  DEF: ["DEF"]
};
function poolInfo(data, key) {
  const [fr, dec] = key.split("-");
  return {
    fr,
    decade: Number(dec),
    city: data.pools[key].l,
    colors: data.franchises[fr].c
  };
}
function draftOptions(data, key, open, taken = /* @__PURE__ */ new Set()) {
  const pool = data.pools[key];
  const out = [];
  const free = (pos) => SLOTS_FOR[pos].filter((s) => open.includes(s));
  for (const [name, pos, rating, year, line] of pool.p) {
    const slots = free(pos);
    const id = `${key}:${name}:${pos}`;
    if (!slots.length || taken.has(name)) continue;
    out.push({ id, kind: "player", name, pos, rating, year, line, slots });
  }
  const city = pool.l;
  if (pool.ol && free("OL").length)
    out.push({ id: `${key}:OL`, kind: "ol", name: `L\xEDnea ofensiva de ${city}`, pos: "OL", rating: pool.ol[0], year: pool.ol[1], line: pool.ol[2], slots: ["OL"] });
  if (pool.df && free("DEF").length)
    out.push({ id: `${key}:DEF`, kind: "def", name: `Defensa de ${city}`, pos: "DEF", rating: pool.df[0], year: pool.df[1], line: pool.df[2], slots: ["DEF"] });
  return out;
}
function makePick(data, key, o, slot) {
  const info = poolInfo(data, key);
  return {
    slot,
    name: o.name,
    rating: o.rating,
    year: o.year,
    line: o.line,
    poolKey: key,
    city: info.city,
    decade: info.decade,
    colors: info.colors
  };
}
function pickDecade(decades, rand = Math.random) {
  const w = decades.map((d) => DECADE_WEIGHT[d] ?? 1);
  let r = rand() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < decades.length; i++) {
    r -= w[i];
    if (r <= 0) return decades[i];
  }
  return decades[decades.length - 1];
}
function pickPool(candidates, rand = Math.random) {
  const byDec = /* @__PURE__ */ new Map();
  for (const k of candidates) {
    const d2 = Number(k.split("-")[1]);
    byDec.set(d2, [...byDec.get(d2) ?? [], k]);
  }
  const d = pickDecade([...byDec.keys()].sort(), rand);
  const list = byDec.get(d);
  return list[Math.floor(rand() * list.length)];
}
var newDraftState = () => ({ lineup: {}, used: [], current: null, respins: { c: 0, d: 0 } });
var openSlots = (st) => SLOTS.filter((s) => !st.lineup[s]);
var takenNames = (st) => new Set(Object.values(st.lineup).map((p) => p.name));
function spinCandidates(data, st, kind) {
  const open = openSlots(st);
  const taken = takenNames(st);
  const usable = (k) => !st.used.includes(k) && draftOptions(data, k, open, taken).length > 0;
  const keys = Object.keys(data.pools);
  if (kind === "s") return keys.filter(usable);
  if (!st.current) return [];
  const cur = poolInfo(data, st.current);
  return keys.filter((k) => {
    if (k === st.current || !usable(k)) return false;
    const i = poolInfo(data, k);
    return kind === "c" ? i.decade === cur.decade : i.fr === cur.fr;
  });
}
var randomDraw = (rand) => (cands, kind) => kind === "c" ? cands[Math.floor(rand() * cands.length)] : pickPool(cands, rand);
function stepDraft(data, st, a, maxRespins, draw) {
  const next = { lineup: { ...st.lineup }, used: [...st.used], current: st.current, respins: { ...st.respins } };
  if (Array.isArray(a)) {
    if (a[0] !== "p" || typeof a[1] !== "string" || !st.current) throw new Error("elecci\xF3n fuera de turno");
    const o = draftOptions(data, st.current, openSlots(st), takenNames(st)).find((x) => x.id === a[1]);
    if (!o) throw new Error("ese jugador no sali\xF3 en la ruleta");
    const slot = o.slots[0];
    next.lineup[slot] = makePick(data, st.current, o, slot);
    next.current = null;
    return next;
  }
  if (a === "s") {
    if (st.current) throw new Error("falta elegir antes de girar");
  } else if (a === "c" || a === "d") {
    if (!st.current) throw new Error("no hay giro que cambiar");
    if (st.respins[a] >= maxRespins) throw new Error("ya no quedan re-giros");
    next.respins[a] += 1;
  } else throw new Error("acci\xF3n desconocida");
  const cands = spinCandidates(data, st, a);
  if (!cands.length) throw new Error("no hay a d\xF3nde girar");
  const target = draw(cands, a);
  if (!cands.includes(target)) throw new Error("giro no v\xE1lido");
  next.used.push(target);
  next.current = target;
  return next;
}
function replayDraft(data, log, rand, maxRespins) {
  if (!Array.isArray(log) || log.length > 400) return { error: "draft no v\xE1lido" };
  const draw = randomDraw(rand);
  let st = newDraftState();
  try {
    for (const a of log) st = stepDraft(data, st, a, maxRespins, draw);
  } catch (e) {
    return { error: e.message };
  }
  return st;
}
var draftComplete = (st) => SLOTS.every((s) => st.lineup[s]);

// src/lib/moderation.ts
var LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s", "!": "i" };
var ANYWHERE = [
  "fuck",
  "motherf",
  "pendej",
  "verga",
  "chinga",
  "mierda",
  "maricon",
  "cabron",
  "pedofil",
  "hitler",
  "nigger",
  "nigga",
  "cunt",
  "whore",
  "asshole",
  "porno",
  "panocha",
  "culero",
  "hijodeputa",
  "putamadre",
  "malparid",
  "gonorrea",
  "hijueputa",
  "faggot"
];
var WORD_START = [
  "puta",
  "puto",
  "joto",
  "culo",
  "zorra",
  "marica",
  "bitch",
  "shit",
  "slut",
  "rape",
  "pussy",
  "retard",
  "violad",
  "ojete",
  "penis",
  "vagina",
  "sexo",
  "dildo",
  "mamada"
];
var base = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[0134578@$!]/g, (c) => LEET[c] ?? c);
var hasDouble = (w) => /(.)\1/.test(w);
var PASSES = [
  { fix: (t) => t, words: () => true },
  { fix: (t) => t.replace(/(.)\1+/g, "$1"), words: (w) => !hasDouble(w) },
  // puuuta → puta (pero "Zora" no es "zorra")
  { fix: (t) => t.replace(/(.)\1{2,}/g, "$1$1"), words: () => true }
  // zorrrra → zorra
];
function isOffensive(text) {
  const b = base(text);
  for (const { fix, words } of PASSES) {
    const n = fix(b);
    const joined = n.replace(/[^a-z]/g, "");
    if (ANYWHERE.some((w) => words(w) && joined.includes(w))) return true;
    const parts = [];
    let run = "";
    for (const p of n.split(/[^a-z]+/).filter(Boolean)) {
      if (p.length === 1) run += p;
      else {
        if (run) parts.push(run);
        run = "";
        parts.push(p);
      }
    }
    if (run) parts.push(run);
    if (parts.some((p) => WORD_START.some((w) => words(w) && p.startsWith(w)))) return true;
  }
  return false;
}

// src/lib/duel.ts
function challengeLineup(data, ch) {
  const out = {};
  for (const [slot, key, name] of ch.l) {
    const pool = data.pools[key];
    if (!pool || !SLOTS.includes(slot)) return null;
    const [fr, dec] = key.split("-");
    const base2 = { slot, poolKey: key, city: pool.l, decade: Number(dec), colors: data.franchises[fr].c };
    let pick = null;
    if (slot === "OL" && pool.ol) pick = { ...base2, name: `L\xEDnea ofensiva de ${pool.l}`, rating: pool.ol[0], year: pool.ol[1], line: pool.ol[2] };
    else if (slot === "DEF" && pool.df) pick = { ...base2, name: `Defensa de ${pool.l}`, rating: pool.df[0], year: pool.df[1], line: pool.df[2] };
    else {
      const pos = slot.replace(/\d/, "");
      const p = pool.p.find((x) => x[0] === name && x[1] === pos);
      if (p) pick = { ...base2, name: p[0], rating: p[2], year: p[3], line: p[4] };
    }
    if (!pick) return null;
    out[slot] = pick;
  }
  return SLOTS.every((s) => out[s]) ? out : null;
}
export {
  challengeLineup,
  draftComplete,
  isOffensive,
  makeRng,
  replayDraft,
  simulateRun,
  totalRecord
};
