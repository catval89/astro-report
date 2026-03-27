// api/astro.js — Vercel serverless function
// Real astronomical calculations + proper timezone handling for accurate Rising sign

const Astronomy = require('astronomy-engine');
const { find: tzFind } = require('geo-tz');
const { DateTime } = require('luxon');

const SIGNS = ['Aries','Taurus','Gemini','Cancer','Leo','Virgo',
               'Libra','Scorpio','Sagittarius','Capricorn','Aquarius','Pisces'];

// ── Astronomy helpers ─────────────────────────────────────────────────────────

function normDeg(d) { return ((d % 360) + 360) % 360; }

function formatPos(lon) {
  const n = normDeg(lon);
  return `${SIGNS[Math.floor(n / 30)]} ${(n % 30).toFixed(1)}°`;
}

function getHouseNum(lon, cusps) {
  const n = normDeg(lon);
  for (let i = 0; i < 12; i++) {
    let s = normDeg(cusps[i]);
    let e = normDeg(cusps[(i + 1) % 12]);
    if (e <= s) e += 360;
    let p = n < s ? n + 360 : n;
    if (p >= s && p < e) return i + 1;
  }
  return 1;
}

function calcGST(jd) {
  const T = (jd - 2451545.0) / 36525;
  return normDeg(280.46061837 + 360.98564736629 * (jd - 2451545.0)
    + 0.000387933 * T * T - T * T * T / 38710000);
}

function calcObliquity(jd) {
  const T = (jd - 2451545.0) / 36525;
  return 23.439291111 - 0.013004167 * T - 0.000000164 * T * T + 0.000000504 * T * T * T;
}

function calcASC(lstDeg, latDeg, oblDeg) {
  const D = Math.PI / 180;
  const ramc = lstDeg * D, lat = latDeg * D, obl = oblDeg * D;
  return normDeg(Math.atan2(-Math.cos(ramc), Math.sin(obl) * Math.tan(lat) + Math.cos(obl) * Math.sin(ramc)) / D + 180);
}

function calcMC(lstDeg, oblDeg) {
  const D = Math.PI / 180;
  const ramc = lstDeg * D, obl = oblDeg * D;
  return normDeg(Math.atan2(Math.sin(ramc), Math.cos(ramc) * Math.cos(obl)) / D);
}

function buildHouseCusps(asc) {
  return Array.from({ length: 12 }, (_, i) => normDeg(asc + i * 30));
}

function calcNorthNode(jd) {
  return normDeg(125.044522 - 0.0529538083 * (jd - 2451545.0));
}

function getPlanetLon(bodyName, date) {
  const vec = Astronomy.GeoVector(bodyName, date, false);
  return normDeg(Astronomy.Ecliptic(vec).elon);
}

function getMoonLon(date) {
  return normDeg(Astronomy.Ecliptic(Astronomy.GeoMoon(date)).elon);
}

// ── Geocoding ─────────────────────────────────────────────────────────────────

async function geocode(location) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(location)}&format=json&limit=1`;
  const resp = await fetch(url, { headers: { 'User-Agent': 'AstroReport/1.0' } });
  const data = await resp.json();
  if (!data?.length) throw new Error(`Could not find location: ${location}`);
  return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
}

// ── Core chart builder ────────────────────────────────────────────────────────

async function buildChart(dob, time, location) {
  const { lat, lon } = await geocode(location);

  // ── Accurate timezone lookup using coordinates + birth date ──────────────
  // geo-tz gives us the IANA timezone string (e.g. "America/Chicago")
  // Luxon then resolves the exact UTC offset including DST for that date
  const tzName = tzFind(lat, lon)[0];
  const [year, month, day] = dob.split('-').map(Number);
  const [hour, min] = time.split(':').map(Number);

  // Build local datetime in the correct timezone, convert to UTC
  const localDT = DateTime.fromObject(
    { year, month, day, hour, minute: min },
    { zone: tzName }
  );
  const utcDT = localDT.toUTC();
  const utcDate = utcDT.toJSDate();

  const jd = 2440587.5 + utcDate.getTime() / 86400000;

  // House calculations
  const obl   = calcObliquity(jd);
  const gst   = calcGST(jd);
  const lst   = normDeg(gst + lon);
  const asc   = calcASC(lst, lat, obl);
  const mc    = calcMC(lst, obl);
  const cusps = buildHouseCusps(asc);

  // Planets
  const bodies = ['Sun','Mercury','Venus','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto'];
  const planets = {};
  for (const name of bodies) {
    const l = getPlanetLon(name, utcDate);
    planets[name] = { lon: l, house: getHouseNum(l, cusps), label: formatPos(l) };
  }
  const ml = getMoonLon(utcDate);
  planets['Moon'] = { lon: ml, house: getHouseNum(ml, cusps), label: formatPos(ml) };
  const nnl = calcNorthNode(jd), snl = normDeg(nnl + 180);
  planets['NorthNode'] = { lon: nnl, house: getHouseNum(nnl, cusps), label: formatPos(nnl) };
  planets['SouthNode'] = { lon: snl, house: getHouseNum(snl, cusps), label: formatPos(snl) };

  return { planets, asc, mc, cusps, lat, lon, jd, tzName };
}

async function buildTransitChart(dateStr, lat, lon, natalCusps) {
  const date = new Date(dateStr + 'T12:00:00Z');
  const jd   = 2440587.5 + date.getTime() / 86400000;
  const obl  = calcObliquity(jd);
  const gst  = calcGST(jd);
  const lst  = normDeg(gst + lon);
  const asc  = calcASC(lst, lat, obl);
  const mc   = calcMC(lst, obl);

  const bodies = ['Sun','Mercury','Venus','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto'];
  const planets = {};
  for (const name of bodies) {
    const l = getPlanetLon(name, date);
    planets[name] = { lon: l, house: getHouseNum(l, natalCusps), label: formatPos(l) };
  }
  const ml = getMoonLon(date);
  planets['Moon'] = { lon: ml, house: getHouseNum(ml, natalCusps), label: formatPos(ml) };
  const nnl = calcNorthNode(jd), snl = normDeg(nnl + 180);
  planets['NorthNode'] = { lon: nnl, house: getHouseNum(nnl, natalCusps), label: formatPos(nnl) };
  planets['SouthNode'] = { lon: snl, house: getHouseNum(snl, natalCusps), label: formatPos(snl) };

  return { planets, asc, mc };
}

// ── Format helpers ────────────────────────────────────────────────────────────

function posBlock(title, chart) {
  const { planets: p, asc, mc } = chart;
  return [
    `=== ${title} (pre-calculated — copy exactly into JSON) ===`,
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

function natalJSON(chart) {
  const { planets: p, asc, mc, cusps } = chart;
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
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'API key not configured' });

  try {
    const { prompt, system, birthData, transitDate } = req.body;

    let prefixBlock = '';
    let natalHint   = '';

    if (birthData?.dob && birthData?.time && birthData?.location) {
      const natal = await buildChart(birthData.dob, birthData.time, birthData.location);

      let transitSection = '';
      if (transitDate) {
        const transit = await buildTransitChart(transitDate, natal.lat, natal.lon, natal.cusps);
        transitSection = '\n\n' + posBlock('TRANSIT POSITIONS (house placements use natal houses)', transit);
      }

      prefixBlock = posBlock('NATAL POSITIONS', natal) + transitSection;
      natalHint   = JSON.stringify(natalJSON(natal));
    }

    const fullPrompt = prefixBlock
      ? `${prefixBlock}\n\nThe "natal" object in your JSON MUST be exactly:\n${natalHint}\n\nDo not change any position, sign, degree, or house number. Your only job is writing the interpretations.\n\n${prompt}`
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
        system: system || 'You are an expert astrologer. Planetary positions are pre-calculated and provided — copy them exactly into the natal object. Do not recalculate anything. Your only job is writing interpretations. Output ONLY valid raw JSON.',
        messages: [{ role: 'user', content: fullPrompt }],
      }),
    });

    const data = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: data.error?.message || 'API error' });
    return res.status(200).json(data);

  } catch (err) {
    console.error('Handler error:', err.message, err.stack);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
};
