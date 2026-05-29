require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), override: true });
const express = require('express');
const cors = require('cors');
const { paymentMiddleware, x402ResourceServer } = require('@x402/express');
const { bazaarResourceServerExtension } = require('@x402/extensions');
const { ExactEvmScheme } = require('@x402/evm/exact/server');
const { HTTPFacilitatorClient } = require('@x402/core/server');

const neoRouter = require('./routes/neo');
const donkiRouter = require('./routes/donki');
const apodRouter = require('./routes/apod');
const mcpRouter = require('./routes/mcp');

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3018;
const PAY_TO = process.env.PAY_TO_ADDRESS || '0x24FAcafEB49b4e3FACF0B3e69604A2F4640c9bf2';
const X402_NETWORK = process.env.X402_NETWORK || 'eip155:8453';
const FACILITATOR_URL = process.env.FACILITATOR_URL || 'https://x402.org/facilitator';

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'agentnasa', port: PORT }));
app.get('/openapi.json', (req, res) => res.sendFile(require('path').join(__dirname, 'openapi.json')));
app.get('/.well-known/oauth-protected-resource', (req, res) => {
  res.json({ resource: 'https://nasa.memoryapi.org/mcp', authorization_servers: [], bearer_methods_supported: [], resource_documentation: 'https://memoryapi.org' });
});
app.get('/.well-known/oauth-authorization-server', (req, res) => {
  res.status(404).json({ error: 'No OAuth required.' });
});

app.use('/mcp', mcpRouter);

try {
  const { createFacilitatorConfig } = require('@coinbase/x402');
  const rawConfig = createFacilitatorConfig(process.env.CDP_API_KEY_NAME, process.env.CDP_API_KEY_PRIVATE_KEY);
  const facilitatorClient = new HTTPFacilitatorClient({ url: rawConfig.url, createAuthHeaders: rawConfig.createAuthHeaders });
  const x402Server = new x402ResourceServer(facilitatorClient)
    .register(X402_NETWORK, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);

  app.use(paymentMiddleware(
    {
      'GET /x402/nasa/neo': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'NASA Near Earth Objects — asteroid tracking data including size, hazard status, closest approach distance and velocity.',
        extensions: { bazaar: { info: {
          description: 'NASA NeoWs asteroid data. Get near-earth objects with size estimates, hazard classification, closest approach distance and velocity.',
          input: { type: 'http', method: 'GET',
            queryParams: { date: '2026-05-29', days: '3', hazardous_only: 'false' },
            schema: { properties: {
              date: { type: 'string', description: 'Start date YYYY-MM-DD (default: today)' },
              days: { type: 'string', description: 'Number of days to fetch (1-7, default: 3)' },
              hazardous_only: { type: 'string', description: 'Only return hazardous asteroids (true/false, default: false)' }
            }, required: [] }
          },
          output: { example: { success: true, period: { start: '2026-05-29', end: '2026-06-01', days: 3 }, total_count: 24, hazardous_count: 2, asteroids: [{ name: '(2026 AB1)', hazardous: false, closest_approach: { miss_distance_km: 1200000 } }], source: 'NASA Center for Near Earth Object Studies' } }
        }}}
      },

      'GET /x402/nasa/donki': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'NASA DONKI space weather — solar flares, coronal mass ejections (CME), and geomagnetic storms.',
        extensions: { bazaar: { info: {
          description: 'NASA Space Weather Database Of Notifications, Knowledge, Information. Get solar flares, CMEs, and geomagnetic storms.',
          input: { type: 'http', method: 'GET',
            queryParams: { type: 'all', days: '7' },
            schema: { properties: {
              type: { type: 'string', description: 'solar_flare, cme, geomagnetic_storm, or all (default: all)' },
              days: { type: 'string', description: 'Days to look back (1-30, default: 7)' }
            }, required: [] }
          },
          output: { example: { success: true, period_days: 7, summary: { solar_flares: 3, cmes: 5, storms: 1 }, events: [], source: 'NASA DONKI' } }
        }}}
      },

      'GET /x402/nasa/apod': {
        accepts: [{ scheme: 'exact', price: '$0.001', network: X402_NETWORK, payTo: PAY_TO }],
        description: 'NASA Astronomy Picture of the Day — daily space imagery with title and explanation.',
        extensions: { bazaar: { info: {
          description: 'NASA Astronomy Picture of the Day. Get stunning space images with scientific explanations by date or random selection.',
          input: { type: 'http', method: 'GET',
            queryParams: { date: '2026-05-29' },
            schema: { properties: {
              date: { type: 'string', description: 'Date YYYY-MM-DD (default: today)' },
              count: { type: 'string', description: 'Get N random pictures (1-10, overrides date)' },
              thumbs: { type: 'string', description: 'Include video thumbnails (true/false)' }
            }, required: [] }
          },
          output: { example: { success: true, date: '2026-05-29', title: 'A Starry Night Sky', url: 'https://apod.nasa.gov/apod/image/...', media_type: 'image', source: 'NASA APOD' } }
        }}}
      }
    },
    x402Server,
    { afterSettle: (req, res, next, s) => { const e = s?.extensionResponses; if (e) console.log('[CDP] EXTENSION-RESPONSES:', JSON.stringify(e)); next(); } },
    null, true
  ));

  console.log('✅ x402 payment middleware registered');
} catch (err) {
  console.warn('⚠️  x402 middleware skipped:', err.message);
}

app.use('/x402/nasa/neo', neoRouter);
app.use('/x402/nasa/donki', donkiRouter);
app.use('/x402/nasa/apod', apodRouter);

app.listen(PORT, () => console.log(`AgentNASA running on port ${PORT}`));
