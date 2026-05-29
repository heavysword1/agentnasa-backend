const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 1800 });

function subtractDays(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

router.get('/', async (req, res) => {
  try {
    const type = req.query.type || 'all';
    const days = Math.min(Math.max(parseInt(req.query.days) || 7, 1), 30);
    const today = new Date().toISOString().split('T')[0];
    const startDate = subtractDays(days);

    const cacheKey = `donki:${type}:${days}:${today}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const API_KEY = process.env.NASA_API_KEY || 'DEMO_KEY';
    const baseParams = { startDate, endDate: today, api_key: API_KEY };

    let solar_flares = [], cmes = [], storms = [];

    const fetchFlares = () => axios.get('https://api.nasa.gov/DONKI/FLR', { params: baseParams, timeout: 15000 }).then(r => r.data || []);
    const fetchCMEs = () => axios.get('https://api.nasa.gov/DONKI/CME', { params: baseParams, timeout: 15000 }).then(r => r.data || []);
    const fetchStorms = () => axios.get('https://api.nasa.gov/DONKI/GST', { params: baseParams, timeout: 15000 }).then(r => r.data || []);

    if (type === 'solar_flare') {
      solar_flares = await fetchFlares();
    } else if (type === 'cme') {
      cmes = await fetchCMEs();
    } else if (type === 'geomagnetic_storm') {
      storms = await fetchStorms();
    } else {
      [solar_flares, cmes, storms] = await Promise.all([fetchFlares(), fetchCMEs(), fetchStorms()]);
    }

    const events = [
      ...solar_flares.map(f => ({ type: 'solar_flare', id: f.flrID, begin_time: f.beginTime, peak_time: f.peakTime, end_time: f.endTime, class: f.classType, source_location: f.sourceLocation, active_region: f.activeRegionNum, link: f.link })),
      ...cmes.map(c => ({ type: 'cme', id: c.activityID, start_time: c.startTime, note: c.note, instruments: (c.instruments || []).map(i => i.displayName), link: c.link })),
      ...storms.map(s => ({ type: 'geomagnetic_storm', id: s.gstID, start_time: s.startTime, kp_index: (s.allKpIndex || []).map(k => ({ observed_time: k.observedTime, kp: k.kpIndex, source: k.source })), link: s.link }))
    ].sort((a, b) => new Date(b.begin_time || b.start_time || 0) - new Date(a.begin_time || a.start_time || 0));

    const result = {
      success: true,
      period_days: days,
      period: { start: startDate, end: today },
      summary: {
        solar_flares: solar_flares.length,
        cmes: cmes.length,
        storms: storms.length
      },
      events,
      source: 'NASA DONKI'
    };

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
