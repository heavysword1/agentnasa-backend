const express = require('express');
const axios = require('axios');
const NodeCache = require('node-cache');
const router = express.Router();

const cache = new NodeCache({ stdTTL: 3600 });

router.get('/', async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const yesterday = new Date(Date.now()-86400000).toISOString().split('T')[0];
    const date = req.query.date || yesterday;
    const count = req.query.count ? Math.min(Math.max(parseInt(req.query.count), 1), 10) : undefined;
    const thumbs = req.query.thumbs === 'true';

    const cacheKey = count ? `apod:count:${count}:${today}` : `apod:${date}`;
    const cached = cache.get(cacheKey);
    if (cached) return res.json(cached);

    const API_KEY = process.env.NASA_API_KEY || 'DEMO_KEY';
    const params = { api_key: API_KEY };
    if (thumbs) params.thumbs = thumbs;
    if (count) {
      params.count = count;
    } else {
      params.date = date;
    }

    const { data } = await axios.get('https://api.nasa.gov/planetary/apod', { params, timeout: 15000 });

    let result;
    if (Array.isArray(data)) {
      result = {
        success: true,
        count: data.length,
        images: data.map(item => ({
          date: item.date,
          title: item.title,
          explanation: item.explanation,
          url: item.url,
          hdurl: item.hdurl,
          media_type: item.media_type,
          copyright: item.copyright,
          thumbnail_url: item.thumbnail_url
        })),
        source: 'NASA APOD'
      };
    } else {
      result = {
        success: true,
        date: data.date,
        title: data.title,
        explanation: data.explanation,
        url: data.url,
        hdurl: data.hdurl,
        media_type: data.media_type,
        copyright: data.copyright,
        thumbnail_url: data.thumbnail_url,
        source: 'NASA APOD'
      };
    }

    cache.set(cacheKey, result);
    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
