import 'dotenv/config';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const VALID_SEVERITIES = new Set(['Critical', 'High', 'Medium', 'Low']);

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    severity: {
      type: 'string',
      enum: ['Critical', 'High', 'Medium', 'Low'],
      description: 'Triage severity classification for the emergency situation.',
    },
    hazardType: {
      type: 'string',
      description: 'Short label for the primary hazard (e.g., Flash Flood, Landslide, Cyclone Surge, Structural Collapse, Disease Outbreak).',
    },
    summary: {
      type: 'string',
      description: 'Concise 2-sentence operational situation assessment.',
    },
    recommendedSupplies: {
      type: 'object',
      properties: {
        food: {
          type: 'integer',
          description: 'Recommended emergency food ration kits for the affected population over 72 hours.',
        },
        water: {
          type: 'integer',
          description: 'Recommended potable drinking water in liters over 72 hours.',
        },
        medicine: {
          type: 'integer',
          description: 'Recommended medical trauma and essential medicine kits.',
        },
        rescue: {
          type: 'integer',
          description: 'Recommended rescue gear/boat/shelter packs.',
        },
      },
      required: ['food', 'water', 'medicine', 'rescue'],
    },
    urgencyFactors: {
      type: 'array',
      items: { type: 'string' },
      description: '3 to 4 concise factual urgency drivers extracted from the report.',
    },
    recommendedActions: {
      type: 'array',
      items: { type: 'string' },
      description: '2 to 3 immediate field dispatch recommendations.',
    },
    confidenceNote: {
      type: 'string',
      description: 'One sentence noting any missing field details or assumptions made.',
    },
  },
  required: [
    'severity',
    'hazardType',
    'summary',
    'recommendedSupplies',
    'urgencyFactors',
    'recommendedActions',
    'confidenceNote',
  ],
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const VALID_FACILITY_CATEGORIES = new Set([
  'relief_center',
  'hospital',
  'shelter',
  'supply_depot',
]);

const VALID_FACILITY_STATUSES = new Set([
  'Operational',
  'Limited Capacity',
  'Standby',
  'Critical Demand',
]);

interface ServerFacility {
  id: string;
  name: string;
  code: string;
  category: 'relief_center' | 'hospital' | 'shelter' | 'supply_depot';
  region: string;
  address: string;
  lat: number;
  lng: number;
  status: 'Operational' | 'Limited Capacity' | 'Standby' | 'Critical Demand';
  resources: { food: number; water: number; medicine: number; rescue: number };
  capacityNote: string;
  updatedAt: string;
}

const facilitiesStore: ServerFacility[] = [
  {
    id: 'fac-kochi-rc',
    name: 'Kochi Central Relief Hub',
    code: 'RC-01',
    category: 'relief_center',
    region: 'Ernakulam',
    address: 'Willingdon Port Sector, Kochi, Kerala',
    lat: 9.9312,
    lng: 76.2673,
    status: 'Operational',
    resources: { food: 4800, water: 52000, medicine: 640, rescue: 140 },
    capacityNote: 'Primary maritime port relief hub with airlift apron and command dispatch.',
    updatedAt: '2026-12-25T20:00:00Z',
  },
  {
    id: 'fac-thrissur-sd',
    name: 'Thrissur Supply Distribution Base',
    code: 'SD-02',
    category: 'supply_depot',
    region: 'Thrissur',
    address: 'NH-544 Logistics Sector, Thrissur, Kerala',
    lat: 10.5276,
    lng: 76.2144,
    status: 'Operational',
    resources: { food: 4200, water: 46000, medicine: 410, rescue: 110 },
    capacityNote: 'Regional bulk warehouse dispatching tanker water and dry ration convoys.',
    updatedAt: '2026-12-25T20:05:00Z',
  },
  {
    id: 'fac-kozhikode-rc',
    name: 'Kozhikode North Relief Center',
    code: 'RC-03',
    category: 'relief_center',
    region: 'Kozhikode',
    address: 'Beach Road Staging Zone, Kozhikode, Kerala',
    lat: 11.2588,
    lng: 75.7804,
    status: 'Operational',
    resources: { food: 2100, water: 21000, medicine: 320, rescue: 85 },
    capacityNote: 'Northern mountain rescue staging hub supporting Wayanad and Nilambur.',
    updatedAt: '2026-12-25T19:50:00Z',
  },
  {
    id: 'fac-alappuzha-med',
    name: 'Alappuzha Field Trauma Station',
    code: 'MD-01',
    category: 'hospital',
    region: 'Alappuzha',
    address: 'Vandanam Response Corridor, Alappuzha, Kerala',
    lat: 9.4188,
    lng: 76.3422,
    status: 'Limited Capacity',
    resources: { food: 320, water: 3600, medicine: 165, rescue: 12 },
    capacityNote: 'Triage unit handling flood injury stabilization and oral rehydration stock.',
    updatedAt: '2026-12-25T20:15:00Z',
  },
  {
    id: 'fac-wayanad-med',
    name: 'Kalpetta Mobile Field Hospital',
    code: 'MD-02',
    category: 'hospital',
    region: 'Wayanad',
    address: 'Kalpetta Hill Sector, Wayanad, Kerala',
    lat: 11.6085,
    lng: 76.083,
    status: 'Critical Demand',
    resources: { food: 240, water: 2400, medicine: 80, rescue: 18 },
    capacityNote: 'Rapid trauma stabilization post serving Meppadi landslide corridor.',
    updatedAt: '2026-12-25T20:20:00Z',
  },
  {
    id: 'fac-aluva-sh',
    name: 'Aluva Transit Emergency Shelter',
    code: 'SH-01',
    category: 'shelter',
    region: 'Ernakulam',
    address: 'Aluva High-Ground Campus, Ernakulam, Kerala',
    lat: 10.1004,
    lng: 76.357,
    status: 'Operational',
    resources: { food: 650, water: 4200, medicine: 25, rescue: 6 },
    capacityNote: 'Dry high-ground shelter accommodating 1,400 displaced residents.',
    updatedAt: '2026-12-25T19:45:00Z',
  },
  {
    id: 'fac-chengannur-sh',
    name: 'Chengannur Community Shelter',
    code: 'SH-02',
    category: 'shelter',
    region: 'Alappuzha',
    address: 'Pamba East High-Ground Zone, Chengannur, Kerala',
    lat: 9.331,
    lng: 76.625,
    status: 'Limited Capacity',
    resources: { food: 290, water: 1900, medicine: 10, rescue: 5 },
    capacityNote: 'Elevated shelter site hosting elderly and vulnerable evacuees.',
    updatedAt: '2026-12-25T20:10:00Z',
  },
  {
    id: 'fac-kottayam-sd',
    name: 'Kottayam Supply Distribution Point',
    code: 'SD-03',
    category: 'supply_depot',
    region: 'Kottayam',
    address: 'Nagampadam Rail Staging Yard, Kottayam, Kerala',
    lat: 9.5985,
    lng: 76.526,
    status: 'Standby',
    resources: { food: 200, water: 900, medicine: 0, rescue: 4 },
    capacityNote: 'Secondary cross-dock depot awaiting incoming rail replenishment.',
    updatedAt: '2026-12-25T19:30:00Z',
  },
];

function clampCoord(value: unknown, min: number, max: number): number | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return Number(num.toFixed(6));
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400 &&
      'body' in err
    ) {
      res.status(400).json({
        error: 'Invalid JSON request body.',
        code: 'INVALID_JSON',
      });
      return;
    }
    next(err);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const hasKey = Boolean(
      process.env.GEMINI_API_KEY?.trim() &&
        process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY',
    );
    const mapsConfigured = Boolean(process.env.VITE_GOOGLE_MAPS_API_KEY?.trim());
    res.json({
      status: 'ok',
      aiConfigured: hasKey,
      mapsConfigured,
    });
  });

  app.get('/api/facilities', (_req: Request, res: Response) => {
    res.json({ facilities: facilitiesStore });
  });

  app.post('/api/facilities', (req: Request, res: Response) => {
    const body = req.body ?? {};
    const name = sanitizeString(body.name, 140);
    const lat = clampCoord(body.lat, -90, 90);
    const lng = clampCoord(body.lng, -180, 180);
    const category = VALID_FACILITY_CATEGORIES.has(body.category)
      ? (body.category as ServerFacility['category'])
      : 'relief_center';
    const status = VALID_FACILITY_STATUSES.has(body.status)
      ? (body.status as ServerFacility['status'])
      : 'Operational';

    if (!name || lat === null || lng === null) {
      res.status(400).json({ error: 'Valid name, latitude, and longitude are required.' });
      return;
    }

    const resInput = body.resources ?? {};
    const prefix =
      category === 'hospital'
        ? 'MD'
        : category === 'shelter'
          ? 'SH'
          : category === 'supply_depot'
            ? 'SD'
            : 'RC';

    const created: ServerFacility = {
      id: `fac-${Date.now()}`,
      name,
      code: sanitizeString(body.code, 16) || `${prefix}-${String(facilitiesStore.length + 1).padStart(2, '0')}`,
      category,
      region: sanitizeString(body.region, 80) || 'Regional Sector',
      address: sanitizeString(body.address, 240) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      lat,
      lng,
      status,
      resources: {
        food: clampInt(resInput.food, 0, 500_000, 0),
        water: clampInt(resInput.water, 0, 5_000_000, 0),
        medicine: clampInt(resInput.medicine, 0, 100_000, 0),
        rescue: clampInt(resInput.rescue, 0, 20_000, 0),
      },
      capacityNote: sanitizeString(body.capacityNote, 320) || 'Coordinated ReliefFlow field facility.',
      updatedAt: new Date().toISOString(),
    };

    facilitiesStore.push(created);
    res.status(201).json({ facility: created });
  });

  app.patch('/api/facilities/:id', (req: Request, res: Response) => {
    const id = sanitizeString(req.params.id, 120);
    const target = facilitiesStore.find((f) => f.id === id);
    if (!target) {
      res.status(404).json({ error: 'Facility not found.' });
      return;
    }

    const body = req.body ?? {};
    if (body.status && VALID_FACILITY_STATUSES.has(body.status)) {
      target.status = body.status as ServerFacility['status'];
    }
    if (body.resources && typeof body.resources === 'object') {
      target.resources = {
        food: clampInt(body.resources.food, 0, 500_000, target.resources.food),
        water: clampInt(body.resources.water, 0, 5_000_000, target.resources.water),
        medicine: clampInt(body.resources.medicine, 0, 100_000, target.resources.medicine),
        rescue: clampInt(body.resources.rescue, 0, 20_000, target.resources.rescue),
      };
    }
    if (typeof body.capacityNote === 'string') {
      target.capacityNote = sanitizeString(body.capacityNote, 320) || target.capacityNote;
    }
    target.updatedAt = new Date().toISOString();
    res.json({ facility: target });
  });

  app.delete('/api/facilities/:id', (req: Request, res: Response) => {
    const id = sanitizeString(req.params.id, 120);
    const idx = facilitiesStore.findIndex((f) => f.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Facility not found.' });
      return;
    }
    facilitiesStore.splice(idx, 1);
    res.json({ deleted: id });
  });

  app.post('/api/analyze-emergency', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const description = sanitizeString(body.description, 2500);
    const locationName = sanitizeString(body.locationName, 140) || 'Unnamed location';
    const population = clampInt(body.population, 1, 10_000_000, 1000);

    if (description.length < 10) {
      res.status(400).json({
        error: 'Please enter an emergency description of at least 10 characters.',
        code: 'INVALID_INPUT',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets, or continue by selecting severity and supply quantities manually.',
        code: 'API_KEY_MISSING',
      });
      return;
    }

    const prompt = [
      `Location: ${locationName}`,
      `Estimated affected population: ${population.toLocaleString('en-US')} people`,
      `Field situation report: ${description}`,
      '',
      'Classify the emergency severity (Critical, High, Medium, or Low) and estimate practical 72-hour relief supply quantities:',
      '- food: emergency ration kits (roughly 1 kit feeds 4 people for 24-48h, scaled by severity/displacement)',
      '- water: potable drinking water in liters (roughly 3-6 liters per person per day for displaced populations)',
      '- medicine: medical trauma & Rx kits (scaled for injuries, waterborne disease risk, and vulnerable populations)',
      '- rescue: rescue packs/boats/ropes/shelter kits (higher for isolated, flooded, collapsed, or landslide-trapped zones)',
    ].join('\n');

    const systemInstruction =
      'You are a senior humanitarian emergency triage analyst for a disaster coordination center. ' +
      'Provide sober, conservative, evidence-based classifications strictly grounded in the submitted field report. ' +
      'Do not exaggerate or invent casualty counts not stated in the report. Keep every string concise and operational.';

    let lastError: unknown = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const interaction = await ai.interactions.create({
          model: 'gemini-helium',
          input: prompt,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'low',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: ANALYSIS_SCHEMA,
          },
          store: false,
        });

        const rawText = interaction.output_text?.trim();
        if (!rawText) {
          throw new Error('Empty response received from Gemini API.');
        }

        const parsed = JSON.parse(rawText);
        const severity = VALID_SEVERITIES.has(parsed.severity) ? parsed.severity : 'Medium';

        const supplies = parsed.recommendedSupplies ?? {};
        res.json({
          analysis: {
            severity,
            hazardType: sanitizeString(parsed.hazardType, 80) || 'General Emergency',
            summary: sanitizeString(parsed.summary, 600),
            recommendedSupplies: {
              food: clampInt(supplies.food, 0, 500_000, Math.ceil(population * 0.5)),
              water: clampInt(supplies.water, 0, 5_000_000, population * 4),
              medicine: clampInt(supplies.medicine, 0, 100_000, Math.ceil(population * 0.08)),
              rescue: clampInt(supplies.rescue, 0, 20_000, Math.ceil(population * 0.02)),
            },
            urgencyFactors: Array.isArray(parsed.urgencyFactors)
              ? parsed.urgencyFactors
                  .slice(0, 5)
                  .map((item: unknown) => sanitizeString(item, 220))
                  .filter(Boolean)
              : [],
            recommendedActions: Array.isArray(parsed.recommendedActions)
              ? parsed.recommendedActions
                  .slice(0, 4)
                  .map((item: unknown) => sanitizeString(item, 240))
                  .filter(Boolean)
              : [],
            confidenceNote: sanitizeString(parsed.confidenceNote, 280),
            analyzedAt: new Date().toISOString(),
            modelUsed: 'gemini-helium',
          },
        });
        return;
      } catch (err: unknown) {
        lastError = err;
        if (attempt === 0) {
          const msg = err instanceof Error ? err.message : String(err);
          const isAuthError =
            msg.includes('API_KEY_INVALID') ||
            msg.includes('PERMISSION_DENIED') ||
            msg.includes('403') ||
            msg.includes('401');
          if (isAuthError) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
      }
    }

    const errMessage = lastError instanceof Error ? lastError.message : 'Unexpected API failure.';
    const lower = errMessage.toLowerCase();
    let statusCode = 502;
    let clientMessage =
      'Gemini analysis could not be completed right now. You can retry or enter severity and supply requirements manually.';
    let code = 'UPSTREAM_ERROR';

    if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
      statusCode = 502;
      code = 'API_KEY_INVALID';
      clientMessage =
        'The configured GEMINI_API_KEY was rejected by the API. Please check it in Settings > Secrets, or classify this emergency manually.';
    } else if (lower.includes('resource_exhausted') || lower.includes('429')) {
      statusCode = 429;
      code = 'RATE_LIMITED';
      clientMessage =
        'Gemini API quota or rate limit reached. Wait briefly and retry, or proceed with manual classification.';
    } else if (lower.includes('timeout') || lower.includes('fetch failed')) {
      statusCode = 504;
      code = 'NETWORK_ERROR';
      clientMessage =
        'Network error reaching Gemini API. Check connectivity and try again, or enter requirements manually.';
    }

    console.error('[analyze-emergency] failed:', errMessage);
    res.status(statusCode).json({ error: clientMessage, code });
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API route not found.' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ReliefFlow AI server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
