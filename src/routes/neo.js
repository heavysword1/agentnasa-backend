const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

function addDays(dateStr, days) {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

router.get('/', async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const date = req.query.date || today;
    const days = Math.min(Math.max(parseInt(req.query.days) || 3, 1), 7);
    const hazardous_only = req.query.hazardous_only === 'true';
    const end_date = addDays(date, days);

    const cacheKey = `neo:${date}:${days}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      let result = cached;
      if (hazardous_only) result = { ...result, asteroids: result.asteroids.filter(a => a.hazardous), total_count: result.asteroids.filter(a => a.hazardous).length };
      return res.json(result);
    }

    const API_KEY = process.env.NASA_API_KEY || 'DEMO_KEY';
    const { data } = await axios.get('https://api.nasa.gov/neo/rest/v1/feed', {
      params: { start_date: date, end_date, api_key: API_KEY },
      timeout: 15000
    });

    const neoByDate = data.near_earth_objects || {};
    const asteroids = [];

    for (const [neoDate, neos] of Object.entries(neoByDate)) {
      for (const neo of neos) {
        const approach = neo.close_approach_data?.[0] || {};
        asteroids.push({
          name: neo.name,
          id: neo.id,
          date: neoDate,
          diameter_m: {
            min: Math.round(neo.estimated_diameter?.meters?.estimated_diameter_min || 0),
            max: Math.round(neo.estimated_diameter?.meters?.estimated_diameter_max || 0)
          },
          hazardous: neo.is_potentially_hazardous_asteroid,
          closest_approach: {
            date: approach.close_approach_date_full || approach.close_approach_date || null,
            velocity_kmh: Math.round(parseFloat(approach.relative_velocity?.kilometers_per_hour || 0)),
            miss_distance_km: Math.round(parseFloat(approach.miss_distance?.kilometers || 0))
          },
          magnitude: neo.absolute_magnitude_h
        });
      }
    }

    asteroids.sort((a, b) => a.closest_approach.miss_distance_km - b.closest_approach.miss_distance_km);

    const result = {
      success: true,
      period: { start: date, end: end_date, days },
      total_count: asteroids.length,
      hazardous_count: asteroids.filter(a => a.hazardous).length,
      asteroids,
      source: 'NASA Center for Near Earth Object Studies'
    };

    cache.set(cacheKey, result);

    if (hazardous_only) {
      const filtered = asteroids.filter(a => a.hazardous);
      return res.json({ ...result, asteroids: filtered, total_count: filtered.length });
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
