const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 1800 });

const TOOLS = [
  {
    name: 'get_near_earth_objects',
    description: 'Get Near Earth Objects (asteroids) from NASA NeoWs. Returns asteroid data including size, hazard status, closest approach distance and velocity.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Start date YYYY-MM-DD (default: today)' },
        days: { type: 'number', description: 'Number of days to fetch (1-7, default: 3)' },
        hazardous_only: { type: 'boolean', description: 'Only return potentially hazardous asteroids (default: false)' }
      }
    }
  },
  {
    name: 'get_space_weather',
    description: 'Get space weather events from NASA DONKI. Includes solar flares, coronal mass ejections (CME), and geomagnetic storms.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', description: 'Event type: solar_flare, cme, geomagnetic_storm, or all (default: all)' },
        days: { type: 'number', description: 'Number of days to look back (1-30, default: 7)' }
      }
    }
  },
  {
    name: 'get_apod',
    description: 'Get NASA Astronomy Picture of the Day. Returns image/video with title, explanation, and URLs.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date YYYY-MM-DD (default: today)' },
        count: { type: 'number', description: 'Get N random pictures (1-10, overrides date)' },
        thumbs: { type: 'boolean', description: 'Include thumbnail URLs for videos' }
      }
    }
  }
];

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

function subtractDays(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

async function executeTool(name, args = {}) {
  const API_KEY = process.env.NASA_API_KEY || 'DEMO_KEY';

  switch (name) {
    case 'get_near_earth_objects': {
      const today = new Date().toISOString().split('T')[0];
      const date = args.date || today;
      const days = Math.min(Math.max(parseInt(args.days) || 3, 1), 7);
      const hazardous_only = args.hazardous_only === true;
      const end_date = addDays(date, days);
      const cacheKey = `mcp:neo:${date}:${days}`;
      const cached = cache.get(cacheKey);
      let result;
      if (cached) {
        result = cached;
      } else {
        const { data } = await axios.get('https://api.nasa.gov/neo/rest/v1/feed', {
          params: { start_date: date, end_date, api_key: API_KEY }, timeout: 15000
        });
        const neoByDate = data.near_earth_objects || {};
        const asteroids = [];
        for (const [neoDate, neos] of Object.entries(neoByDate)) {
          for (const neo of neos) {
            const approach = neo.close_approach_data?.[0] || {};
            asteroids.push({
              name: neo.name, id: neo.id, date: neoDate,
              diameter_m: { min: Math.round(neo.estimated_diameter?.meters?.estimated_diameter_min || 0), max: Math.round(neo.estimated_diameter?.meters?.estimated_diameter_max || 0) },
              hazardous: neo.is_potentially_hazardous_asteroid,
              closest_approach: { date: approach.close_approach_date_full || approach.close_approach_date || null, velocity_kmh: Math.round(parseFloat(approach.relative_velocity?.kilometers_per_hour || 0)), miss_distance_km: Math.round(parseFloat(approach.miss_distance?.kilometers || 0)) },
              magnitude: neo.absolute_magnitude_h
            });
          }
        }
        asteroids.sort((a, b) => a.closest_approach.miss_distance_km - b.closest_approach.miss_distance_km);
        result = { success: true, period: { start: date, end: end_date, days }, total_count: asteroids.length, hazardous_count: asteroids.filter(a => a.hazardous).length, asteroids, source: 'NASA Center for Near Earth Object Studies' };
        cache.set(cacheKey, result);
      }
      if (hazardous_only) {
        const filtered = result.asteroids.filter(a => a.hazardous);
        return { ...result, asteroids: filtered, total_count: filtered.length };
      }
      return result;
    }

    case 'get_space_weather': {
      const type = args.type || 'all';
      const days = Math.min(Math.max(parseInt(args.days) || 7, 1), 30);
      const today = new Date().toISOString().split('T')[0];
      const startDate = subtractDays(days);
      const cacheKey = `mcp:donki:${type}:${days}:${today}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const baseParams = { startDate, endDate: today, api_key: API_KEY };
      const fetchFlares = () => axios.get('https://api.nasa.gov/DONKI/FLR', { params: baseParams, timeout: 15000 }).then(r => r.data || []);
      const fetchCMEs = () => axios.get('https://api.nasa.gov/DONKI/CME', { params: baseParams, timeout: 15000 }).then(r => r.data || []);
      const fetchStorms = () => axios.get('https://api.nasa.gov/DONKI/GST', { params: baseParams, timeout: 15000 }).then(r => r.data || []);
      let solar_flares = [], cmes = [], storms = [];
      if (type === 'solar_flare') solar_flares = await fetchFlares();
      else if (type === 'cme') cmes = await fetchCMEs();
      else if (type === 'geomagnetic_storm') storms = await fetchStorms();
      else [solar_flares, cmes, storms] = await Promise.all([fetchFlares(), fetchCMEs(), fetchStorms()]);
      const events = [
        ...solar_flares.map(f => ({ type: 'solar_flare', id: f.flrID, begin_time: f.beginTime, peak_time: f.peakTime, end_time: f.endTime, class: f.classType, source_location: f.sourceLocation, active_region: f.activeRegionNum, link: f.link })),
        ...cmes.map(c => ({ type: 'cme', id: c.activityID, start_time: c.startTime, note: c.note, instruments: (c.instruments || []).map(i => i.displayName), link: c.link })),
        ...storms.map(s => ({ type: 'geomagnetic_storm', id: s.gstID, start_time: s.startTime, kp_index: (s.allKpIndex || []).map(k => ({ observed_time: k.observedTime, kp: k.kpIndex, source: k.source })), link: s.link }))
      ].sort((a, b) => new Date(b.begin_time || b.start_time || 0) - new Date(a.begin_time || a.start_time || 0));
      const result = { success: true, period_days: days, period: { start: startDate, end: today }, summary: { solar_flares: solar_flares.length, cmes: cmes.length, storms: storms.length }, events, source: 'NASA DONKI' };
      cache.set(cacheKey, result);
      return result;
    }

    case 'get_apod': {
      const today = new Date().toISOString().split('T')[0];
      const date = args.date || today;
      const count = args.count ? Math.min(Math.max(parseInt(args.count), 1), 10) : undefined;
      const thumbs = args.thumbs === true;
      const cacheKey = count ? `mcp:apod:count:${count}:${today}` : `mcp:apod:${date}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      const params = { api_key: API_KEY, thumbs };
      if (count) params.count = count; else params.date = date;
      const { data } = await axios.get('https://api.nasa.gov/planetary/apod', { params, timeout: 15000 });
      let result;
      if (Array.isArray(data)) {
        result = { success: true, count: data.length, images: data.map(item => ({ date: item.date, title: item.title, explanation: item.explanation, url: item.url, hdurl: item.hdurl, media_type: item.media_type, copyright: item.copyright, thumbnail_url: item.thumbnail_url })), source: 'NASA APOD' };
      } else {
        result = { success: true, date: data.date, title: data.title, explanation: data.explanation, url: data.url, hdurl: data.hdurl, media_type: data.media_type, copyright: data.copyright, thumbnail_url: data.thumbnail_url, source: 'NASA APOD' };
      }
      cache.set(cacheKey, result);
      return result;
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

router.get('/', (req, res) => {
  res.json({ name: 'AgentNASA', version: '1.0.0', transport: 'http', protocol: 'mcp', tools: TOOLS.map(t => t.name) });
});

router.post('/', async (req, res) => {
  const { method, params, id } = req.body;
  try {
    let result;
    switch (method) {
      case 'initialize':
        result = { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'AgentNASA', version: '1.0.0' } };
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        const { name, arguments: args = {} } = params;
        const toolResult = await executeTool(name, args);
        result = { content: [{ type: 'text', text: JSON.stringify(toolResult, null, 2) }] };
        break;
      }
      default:
        return res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    }
    res.json({ jsonrpc: '2.0', id, result });
  } catch (err) {
    res.json({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
  }
});

module.exports = router;
