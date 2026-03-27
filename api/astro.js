// api/astro.js — Vercel serverless function
// Real astronomical calculations + proper timezone + adaptive window scanning

const Astronomy = require('astronomy-engine');
const { find: tzFind } = require('geo-tz');
const { DateTime } = require('luxon');

const SIGNS = ['Aries','Taurus','Gemini','Cancer','Leo','Virgo',
               'Libra','Scorpio','Sagittarius','Capricorn','Aquarius','Pisces'];
const BODIES = ['Sun','Moon','Mercury','Venus','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto'];

const ALL_ASPECTS = [
  { name:'conjunction', deg:0,   orb:3 },
  { name:'opposition',  deg:180, orb:3 },
  { name:'square',      deg:90,  orb:3 },
  { name:'trine',       deg:120, orb:3 },
  { name:'sextile',     deg:60,  orb:2 },
];
const MAJOR_ASPECTS = [
  { name:'conjunction', deg:0,   orb:3 },
  { name:'opposition',  deg:180, orb:3 },
  { name:'square',      deg:90,  orb:3 },
];

// ── Math helpers ──────────────────────────────────────────────────────────────

function normDeg(d) { return ((d % 360) + 360) % 360; }
function signOf(lon) { return Math.floor(normDeg(lon) / 30); }
function formatPos(lon) {
  const n = normDeg(lon);
  return `${SIGNS[Math.floor(n/30)]} ${(n%30).toFixed(1)}°`;
}
function aspectDiff(a, b) {
  const d = Math.abs(((a - b) % 360 + 360) % 360);
  return d > 180 ? 360 - d : d;
}
function getHouseNum(lon, cusps) {
  const n = normDeg(lon);
  for (let i = 0; i < 12; i++) {
    let s = normDeg(cusps[i]);
    let e = normDeg(cusps[(i+1)%12]);
    if (e <= s) e += 360;
    let p = n < s ? n + 360 : n;
    if (p >= s && p < e) return i + 1;
  }
  return 1;
}

// ── Astronomy helpers ─────────────────────────────────────────────────────────

function calcGST(jd) {
  const T = (jd - 2451545.0) / 36525;
  return normDeg(280.46061837 + 360.98564736629*(jd-2451545.0)
    + 0.000387933*T*T - T*T*T/38710000);
}
function calcObliquity(jd) {
  const T = (jd - 2451545.0) / 36525;
  return 23.439291111 - 0.013004167*T - 0.000000164*T*T + 0.000000504*T*T*T;
}
function calcASC(lstDeg, latDeg, oblDeg) {
  const D = Math.PI/180;
  const ramc=lstDeg*D, lat=latDeg*D, obl=oblDeg*D;
  return normDeg(Math.atan2(-Math.cos(ramc), Math.sin(obl)*Math.tan(lat)+Math.cos(obl)*Math.sin(ramc))/D + 180);
}
function calcMC(lstDeg, oblDeg) {
  const D = Math.PI/180;
  return normDeg(Math.atan2(Math.sin(lstDeg*D), Math.cos(lstDeg*D)*Math.cos(oblDeg*D))/D);
}
function buildHouseCusps(asc) {
  return Array.from({length:12}, (_,i) => normDeg(asc + i*30));
}
function calcNorthNode(jd) {
  return normDeg(125.044522 - 0.0529538083*(jd-2451545.0));
}
function getPlanetLon(name, date) {
  if (name === 'Moon') return normDeg(Astronomy.Ecliptic(Astronomy.GeoMoon(date)).elon);
  return normDeg(Astronomy.Ecliptic(Astronomy.GeoVector(name, date, false)).elon);
}

// ── Geocoding ─────────────────────────────────────────────────────────────────

async function geocode(location) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(location)}&format=json&limit=1`;
  const resp = await fetch(url, { headers:{'User-Agent':'AstroReport/1.0'} });
  const data = await resp.json();
  if (!data?.length) throw new Error(`Could not find location: ${location}`);
  return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
}

// ── Natal chart ───────────────────────────────────────────────────────────────

async function buildNatalChart(dob, time, location) {
  const { lat, lon } = await geocode(location);
  const tzName = tzFind(lat, lon)[0];
  const [year, month, day] = dob.split('-').map(Number);
  const [hour, min] = time.split(':').map(Number);
  const utcDate = DateTime.fromObject({year,month,day,hour,minute:min},{zone:tzName}).toUTC().toJSDate();
  const jd = 2440587.5 + utcDate.getTime()/86400000;

  const obl=calcObliquity(jd), gst=calcGST(jd);
  const lst=normDeg(gst+lon);
  const asc=calcASC(lst,lat,obl), mc=calcMC(lst,obl);
  const cusps=buildHouseCusps(asc);

  const planets = {};
  for (const name of ['Sun','Mercury','Venus','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto']) {
    const l = getPlanetLon(name, utcDate);
    planets[name] = { lon:l, house:getHouseNum(l,cusps), label:formatPos(l) };
  }
  const ml = getPlanetLon('Moon', utcDate);
  planets['Moon'] = { lon:ml, house:getHouseNum(ml,cusps), label:formatPos(ml) };
  const nnl=calcNorthNode(jd), snl=normDeg(nnl+180);
  planets['NorthNode'] = { lon:nnl, house:getHouseNum(nnl,cusps), label:formatPos(nnl) };
  planets['SouthNode']  = { lon:snl, house:getHouseNum(snl,cusps), label:formatPos(snl) };

  return { planets, asc, mc, cusps, lat, lon, jd };
}

// ── Adaptive window scanner ───────────────────────────────────────────────────
// Automatically adjusts scan resolution, aspect depth, and Moon reporting
// based on how long the window is — keeps output focused and Vercel fast.

function getWindowConfig(days) {
  if (days <= 14) {
    // Weekly / fortnightly: full detail, daily scan
    return {
      stepDays:    1,
      aspects:     ALL_ASPECTS,
      skipSlowSlow: true,
      moonMode:    'daily',       // every day
      label:       'week',
    };
  } else if (days <= 60) {
    // Monthly: every 3 days, all aspects, Moon weekly summary
    return {
      stepDays:    3,
      aspects:     ALL_ASPECTS,
      skipSlowSlow: true,
      moonMode:    'weekly',      // one entry per week
      label:       'month',
    };
  } else if (days <= 180) {
    // Seasonal (up to 6 months): weekly scan, major aspects only
    return {
      stepDays:    7,
      aspects:     MAJOR_ASPECTS,
      skipSlowSlow: true,
      moonMode:    'none',        // skip Moon (too many entries)
      label:       'season',
    };
  } else {
    // Annual+: fortnightly scan, outer-planet major aspects only
    return {
      stepDays:    14,
      aspects:     MAJOR_ASPECTS,
      skipSlowSlow: true,
      skipFastTransit: true,      // skip Sun/Moon/Mercury/Venus vs natal
      moonMode:    'none',
      label:       'year',
    };
  }
}

function scanWindow(fromStr, toStr, natalPlanets) {
  const from = new Date(fromStr + 'T12:00:00Z');
  const to   = new Date(toStr   + 'T12:00:00Z');
  const days  = Math.round((to - from) / 86400000) + 1;
  const cfg   = getWindowConfig(days);

  const ingresses = [];
  const moonDays  = [];
  const aspects   = [];

  // Seed previous sign state
  const seed = new Date(from); seed.setDate(seed.getDate() - 1);
  const prevSign = {};
  for (const b of BODIES) prevSign[b] = signOf(getPlanetLon(b, seed));

  const inAspect  = {};
  let   moonWeekStart = null;
  let   moonWeekSign  = null;

  let cur = new Date(from);
  while (cur <= to) {
    const dateStr = cur.toISOString().split('T')[0];

    // Always scan daily for ingresses regardless of stepDays
    // (so we don't miss a sign change between steps)
    for (const b of BODIES) {
      const lon  = getPlanetLon(b, cur);
      const sign = signOf(lon);

      // Ingress detection (always daily)
      if (sign !== prevSign[b]) {
        // Skip Moon ingresses for long windows (too noisy)
        if (!(b === 'Moon' && days > 60)) {
          ingresses.push({ date:dateStr, planet:b, sign:SIGNS[sign] });
        }
        prevSign[b] = sign;
      }

      // Moon tracking
      if (b === 'Moon') {
        if (cfg.moonMode === 'daily') {
          moonDays.push({ date:dateStr, sign:SIGNS[sign], pos:formatPos(lon) });
        } else if (cfg.moonMode === 'weekly') {
          // Summarise Moon sign per week — record when sign changes within weekly buckets
          const week = Math.floor((cur - from) / (7 * 86400000));
          if (moonWeekSign !== SIGNS[sign]) {
            moonDays.push({ date:dateStr, sign:SIGNS[sign], pos:formatPos(lon) });
            moonWeekSign = SIGNS[sign];
          }
        }
      }
    }

    // Aspect scanning — only on step intervals
    const dayOffset = Math.round((cur - from) / 86400000);
    if (dayOffset % cfg.stepDays === 0) {
      for (const body of BODIES) {
        const isSlowTransit = ['Jupiter','Saturn','Uranus','Neptune','Pluto'].includes(body);
        const isFastTransit = ['Sun','Moon','Mercury','Venus'].includes(body);
        if (cfg.skipFastTransit && isFastTransit) continue;

        const lon = getPlanetLon(body, cur);

        for (const [nName, nLon] of Object.entries(natalPlanets)) {
          const isSlowNatal = ['Jupiter','Saturn','Uranus','Neptune','Pluto'].includes(nName);
          if (cfg.skipSlowSlow && isSlowTransit && isSlowNatal) continue;

          for (const asp of cfg.aspects) {
            const diff = aspectDiff(lon, nLon);
            const key  = `${body}-${nName}-${asp.name}`;
            const hit  = Math.abs(diff - asp.deg) <= asp.orb;

            if (hit && !inAspect[key]) {
              aspects.push({ date:dateStr, transit:body, aspect:asp.name, natal:nName });
              inAspect[key] = true;
            } else if (!hit && inAspect[key]) {
              inAspect[key] = false;
            }
          }
        }
      }
    }

    cur.setDate(cur.getDate() + 1);
  }

  return { ingresses, moonDays, aspects, days, label: cfg.label };
}

// ── Format helpers ────────────────────────────────────────────────────────────

function posBlock(chart) {
  const { planets:p, asc, mc } = chart;
  return [
    `=== NATAL POSITIONS (pre-calculated — copy exactly into JSON natal object) ===`,
    `Rising (ASC): ${formatPos(asc)}`,
    `Midheaven (MC): ${formatPos(mc)}`,
    `Sun: ${p.Sun.label} · House ${p.Sun.house}`,
    `Moon: ${p.Moon.label} · House ${p.Moon.house}`,
    `Mercury: ${p.Mercury.label} · House ${p.Mercury.house}`,
    `Venus: ${p.Venus.label} · House ${p.Venus.house}`,
    `Mars: ${p.Mars.label} · House ${p.Mars.house}`,
    `Jupiter: ${p.Jupiter.label} · House ${p.Jupiter.house}`,
    `Saturn: ${p.Saturn.label} · House ${p.Saturn.house}`,
    `Uranus: ${p.Uranus.label} · House ${p.Uranus.house}`,
    `Neptune: ${p.Neptune.label} · House ${p.Neptune.house}`,
    `Pluto: ${p.Pluto.label} · House ${p.Pluto.house}`,
    `North Node: ${p.NorthNode.label} · House ${p.NorthNode.house}`,
    `South Node: ${p.SouthNode.label} · House ${p.SouthNode.house}`,
  ].join('\n');
}

function windowBlock(w) {
  const lines = [
    `=== PLANETARY EVENTS — ${w.days}-day window (${w.label} resolution) ===`,
    `Use these for time-specific interpretations. Reference exact dates where relevant.`,
  ];

  if (w.ingresses.length) {
    lines.push('\nPLANET SIGN CHANGES:');
    w.ingresses.forEach(i => lines.push(`  ${i.date}: ${i.planet} enters ${i.sign}`));
  }

  if (w.moonDays.length) {
    const heading = w.days <= 14 ? 'MOON DAY BY DAY:' : 'MOON SIGN SHIFTS:';
    lines.push('\n' + heading);
    w.moonDays.forEach(m => lines.push(`  ${m.date}: Moon in ${m.sign} (${m.pos})`));
  }

  if (w.aspects.length) {
    const heading = w.days > 180 ? 'MAJOR OUTER PLANET ASPECTS:' : 'KEY ASPECTS (transit → natal):';
    lines.push('\n' + heading);
    w.aspects.forEach(a => lines.push(`  ${a.date}: ${a.transit} ${a.aspect} natal ${a.natal}`));
  }

  // Guidance for Claude based on window length
  if (w.days <= 14) {
    lines.push('\nWrite a day-by-day or day-cluster reading. Reference specific dates.');
  } else if (w.days <= 60) {
    lines.push('\nWrite a week-by-week reading. Group events into meaningful phases.');
  } else if (w.days <= 180) {
    lines.push('\nWrite a monthly or seasonal reading. Identify 2-3 dominant themes across the period.');
  } else {
    lines.push('\nWrite a yearly overview. Identify the 3-4 most significant transits and how they evolve.');
  }

  return lines.join('\n');
}

function natalJSONObj(chart) {
  const { planets:p, asc, mc, cusps } = chart;
  return {
    rising:    formatPos(asc),
    mc:        formatPos(mc),
    sun:       `${p.Sun.label} · House ${p.Sun.house}`,
    moon:      `${p.Moon.label} · House ${p.Moon.house}`,
    mercury:   `${p.Mercury.label} · House ${p.Mercury.house}`,
    venus:     `${p.Venus.label} · House ${p.Venus.house}`,
    mars:      `${p.Mars.label} · House ${p.Mars.house}`,
    jupiter:   `${p.Jupiter.label} · House ${p.Jupiter.house}`,
    saturn:    `${p.Saturn.label} · House ${p.Saturn.house}`,
    uranus:    `${p.Uranus.label} · House ${p.Uranus.house}`,
    neptune:   `${p.Neptune.label} · House ${p.Neptune.house}`,
    pluto:     `${p.Pluto.label} · House ${p.Pluto.house}`,
    northNode: `${p.NorthNode.label} · House ${p.NorthNode.house}`,
    southNode: `${p.SouthNode.label} · House ${p.SouthNode.house}`,
    planetDegrees: {
      sun:       parseFloat(p.Sun.lon.toFixed(2)),
      moon:      parseFloat(p.Moon.lon.toFixed(2)),
      mercury:   parseFloat(p.Mercury.lon.toFixed(2)),
      venus:     parseFloat(p.Venus.lon.toFixed(2)),
      mars:      parseFloat(p.Mars.lon.toFixed(2)),
      jupiter:   parseFloat(p.Jupiter.lon.toFixed(2)),
      saturn:    parseFloat(p.Saturn.lon.toFixed(2)),
      uranus:    parseFloat(p.Uranus.lon.toFixed(2)),
      neptune:   parseFloat(p.Neptune.lon.toFixed(2)),
      pluto:     parseFloat(p.Pluto.lon.toFixed(2)),
      northNode: parseFloat(p.NorthNode.lon.toFixed(2)),
      ascendant: parseFloat(asc.toFixed(2)),
    },
    houseCusps: cusps.map(c => parseFloat(c.toFixed(2))),
  };
}

// ── Handler ───────────────────────────────────────────────────────────────────

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error:'API key not configured' });

  try {
    const { prompt, system, birthData, dateFrom, dateTo } = req.body;

    let prefixBlock = '';
    let natalHint   = '';

    if (birthData?.dob && birthData?.time && birthData?.location) {
      const natal = await buildNatalChart(birthData.dob, birthData.time, birthData.location);

      const natalLons = {};
      for (const [k,v] of Object.entries(natal.planets)) natalLons[k] = v.lon;

      const from = dateFrom || new Date().toISOString().split('T')[0];
      const to   = dateTo   || from;
      const win  = scanWindow(from, to, natalLons);

      prefixBlock = posBlock(natal) + '\n\n' + windowBlock(win);
      natalHint   = JSON.stringify(natalJSONObj(natal));
    }

    const fullPrompt = prefixBlock
      ? `${prefixBlock}\n\nIMPORTANT: The "natal" object in your JSON MUST be exactly:\n${natalHint}\n\nDo not change any position, sign, degree, or house. Use the planetary events above to write time-specific interpretations.\n\n${prompt}`
      : prompt;

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 4000,
        system: system || 'You are an expert astrologer. Natal positions are pre-calculated — copy them exactly into the natal JSON object without changes. Use the planetary events list to write time-specific readings. Scale the reading style to the window length as instructed. Output ONLY valid raw JSON.',
        messages: [{ role:'user', content:fullPrompt }],
      }),
    });

    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error:data.error?.message||'API error' });
    return res.status(200).json(data);

  } catch (err) {
    console.error('Handler error:', err.message);
    return res.status(500).json({ error:err.message||'Internal server error' });
  }
};
