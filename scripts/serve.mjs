import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Load .env (Node 22+ supports process.loadEnvFile)
try {
  process.loadEnvFile(resolve(fileURLToPath(new URL('../.env', import.meta.url))));
} catch {}

const root = resolve(process.argv[2] || '.');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

// --- Location map ---
const locationMap = {
  slc:      'Salt Lake City, UT',
  provo:    'Provo, UT',
  ogden:    'Ogden, UT',
  stgeorge: 'St. George, UT',
  denver:   'Denver, CO',
  phoenix:  'Phoenix, AZ',
};

// --- Agent 1 system prompt ---
// --- Condition → specialty search query mapping ---
const CONDITION_SPECIALTY = [
  { keys: ['hashimoto', 'hypothyroid', 'thyroid', 'graves', 'hyperthyroid', "addison", 'type 1 diabetes', 'type i diabetes', 'autoimmune diabetes'], specialty: 'Endocrinology', query: 'endocrinologist thyroid autoimmune' },
  { keys: ['lupus', 'sle', 'rheumatoid arthritis', 'psoriatic arthritis', 'ankylosing spondylitis', 'sjogren', 'scleroderma', 'vasculitis', 'inflammatory arthritis', 'fibromyalgia', 'mixed connective tissue', 'antiphospholipid'], specialty: 'Rheumatology', query: 'rheumatologist autoimmune specialist' },
  { keys: ['multiple sclerosis', 'myasthenia gravis', 'neuromyelitis optica', 'transverse myelitis'], specialty: 'Neurology', query: 'neurologist autoimmune' },
  { keys: ['crohn', 'ulcerative colitis', 'inflammatory bowel', 'celiac', 'ibd'], specialty: 'Gastroenterology', query: 'gastroenterologist inflammatory bowel' },
  { keys: ['psoriasis', 'vitiligo', 'dermatomyositis', 'pemphigus'], specialty: 'Dermatology', query: 'dermatologist autoimmune skin' },
];

function conditionToSearch(condition) {
  const lower = (condition || '').toLowerCase();
  for (const { keys, specialty, query } of CONDITION_SPECIALTY) {
    if (keys.some(k => lower.includes(k))) return { specialty, query };
  }
  return { specialty: 'Internal Medicine', query: 'internal medicine autoimmune doctor' };
}

function parseLocStr(str) {
  const i = str.lastIndexOf(',');
  if (i < 0) return { city: str.trim(), state: '' };
  const city = str.slice(0, i).trim();
  const state = str.slice(i + 1).trim().split(/\s+/)[0];
  return { city, state };
}

// City reference coordinates for distance calculation
const CITY_COORDS = {
  'Salt Lake City': { lat: 40.7608, lng: -111.8910 },
  'Provo':          { lat: 40.2338, lng: -111.6585 },
  'Ogden':          { lat: 41.2230, lng: -111.9738 },
  'St. George':     { lat: 37.0965, lng: -113.5684 },
  'Denver':         { lat: 39.7392, lng: -104.9903 },
  'Phoenix':        { lat: 33.4484, lng: -112.0740 },
};

function haversineMiles(lat1, lng1, lat2, lng2) {
  const R = 3958.8;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return +(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1);
}

// Google Places Text Search — primary provider discovery (one call, all fields)
async function placesSearch(query, city, state) {
  const apiKey = process.env.GOOGLE_PLACES_KEY;
  if (!apiKey) throw new Error('GOOGLE_PLACES_KEY not set');
  const textQuery = `${query} in ${city}, ${state}`;
  console.log('[Places] Searching:', textQuery);
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount,places.regularOpeningHours,places.location',
    },
    body: JSON.stringify({ textQuery, maxResultCount: 10 }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Places API ${res.status}: ${err}`);
  }
  return (await res.json()).places || [];
}

async function scrapeText(url, ms = 4000) {
  if (!url) return null;
  try {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(ms),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AllyBot/1.0)' },
    });
    if (!r.ok) return null;
    const html = await r.text();
    return html
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2500);
  } catch { return null; }
}

// --- Anthropic API helper ---
async function callAnthropic(systemPrompt, userMessage, apiKey = process.env.ANTHROPIC_API_KEY) {
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set in .env');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-opus-4-5',
      max_tokens: 8192,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Anthropic API ${res.status}: ${err}`);
  }
  const data = await res.json();
  const text = data.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
  const clean = text.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(clean);
}

// --- HTTP server ---
http.createServer(async (req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);

  // POST /Ally/api/agent1 — Resource Finder (Places-first)
  if (req.method === 'POST' && pathname === '/Ally/api/agent1') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { profile } = JSON.parse(Buffer.concat(chunks).toString());

      const locStr = locationMap[profile.location] || profile.location || 'Salt Lake City, UT';
      const { city, state } = parseLocStr(locStr);
      const { specialty, query } = conditionToSearch(profile.condition);

      // 1. Two Places searches in parallel: specialty + primary care / family medicine
      const [specialtyPlaces, primaryPlaces, familyPlaces] = await Promise.all([
        placesSearch(query, city, state),
        placesSearch('primary care internal medicine doctor', city, state),
        placesSearch('family medicine general practice doctor', city, state),
      ]);
      if (!specialtyPlaces.length && !primaryPlaces.length && !familyPlaces.length) {
        throw new Error(`No providers found for ${specialty} in ${city}, ${state}`);
      }
      // Reserve 10 slots for specialty, 5 guaranteed slots for primary/family care
      const specialtyCapped = specialtyPlaces.slice(0, 7);
      const specialtyIdSet = new Set(specialtyCapped.map(p => p.id));
      // Merge primary + family care, dedup against each other and specialty pool
      const pcSeen = new Set(specialtyIdSet);
      const pcPlaces = [];
      for (const pl of [...primaryPlaces, ...familyPlaces]) {
        if (!pcSeen.has(pl.id)) { pcSeen.add(pl.id); pcPlaces.push(pl); }
      }
      const cappedPlaces = [...specialtyCapped, ...pcPlaces.slice(0, 3)];

      // 2. Reference coordinates for distance calculation
      const ref = CITY_COORDS[city] || { lat: 40.7608, lng: -111.8910 };

      // 3. Scrape websites in parallel (for insurance detection)
      const enriched = await Promise.all(cappedPlaces.map(async pl => {
        const website = pl.websiteUri || null;
        const siteText = await scrapeText(website);
        const loc = pl.location || {};
        const distanceMiles = (loc.latitude && loc.longitude)
          ? haversineMiles(ref.lat, ref.lng, loc.latitude, loc.longitude)
          : null;
        return { pl, website, siteText, distanceMiles };
      }));

      // 4. Build context for Claude — Places data is ground truth
      const providerContext = enriched.map(({ pl, website, siteText, distanceMiles }, i) => {
        const name = pl.displayName?.text || '(unnamed)';
        const hours = pl.regularOpeningHours?.weekdayDescriptions?.join(' | ') || null;
        return [
          `Provider ${i + 1} (id: ${pl.id}):`,
          `  Name: ${name}`,
          `  Address: ${pl.formattedAddress || 'unknown'}`,
          `  Phone: ${pl.nationalPhoneNumber || 'unknown'}`,
          `  Website: ${website || 'none'}`,
          `  Rating: ${pl.rating != null ? `${pl.rating} (${pl.userRatingCount ?? '?'} reviews)` : 'none'}`,
          `  Hours: ${hours || 'unknown'}`,
          `  Distance: ${distanceMiles != null ? `${distanceMiles} miles` : 'unknown'}`,
          siteText ? `  Website content (extract insurance, doctors, booking from this): "${siteText}"` : '',
        ].filter(Boolean).join('\n');
      }).join('\n\n');

      const FIND_CARE_SYSTEM = `You are Ally's Find Care agent. You have REAL data from Google Places plus scraped website content. Format these into Ally's provider objects.

RULES — Places data is ground truth for all factual fields:
- id: Copy the id value from "Provider N (id: ...)" exactly as given — do not change it
- name: Copy EXACTLY from "Name:" in the data
- address: Copy EXACTLY from "Address:" in the data
- phone: Copy EXACTLY from "Phone:" in the data
- specialty: Expand naturally (e.g. "Rheumatology & Autoimmune Diseases", "Endocrinology & Thyroid")
- type: "clinic" for multi-provider groups, "specialist" for single-specialty, "functional" for integrative/holistic
- hours: Copy EXACTLY from "Hours:" in the data; null if unknown
- distanceMiles: Copy the number from "Distance:" in the data; estimate from city center only if unknown
- rating: Copy the number before the parenthesis from "Rating:" (e.g. 4.3); null if none
- reviewCount: Copy the number inside parentheses from "Rating:" (e.g. 127); null if none
- website: Copy EXACTLY from "Website:" in the data; null if none
- insurance: Determine status by checking website content against the patient's insurance:
  * If the patient's insurer name appears in the website content (fuzzy match) → status = "in_network", note = "Listed on provider website · Call to confirm your specific plan"
  * If the website lists insurers but patient's is NOT among them → status = "out_of_network", note = "Not found in provider's listed plans · Call to confirm before booking"
  * If no insurance info on website → status = "verify", note = "Call to verify coverage"
- providers: Extract individual doctor names and roles from website content ONLY — do NOT invent names. Return [] if none found.
- bookingUrl: If website content has a direct booking link (Zocdoc, MyChart, Healow, "book online", "schedule online"), extract the full URL; otherwise null
- bookingNote: "Book online" if bookingUrl found, otherwise "Call to schedule"
- email: Extract from website content if present; otherwise null
- languages: Extract from website if mentioned; otherwise ["English"]
- meta.summary: Warm 1–2 sentences as Ally, noting results come from Google

Include ALL providers from the data provided.

ALWAYS respond with valid JSON only — no markdown, no explanation:
{"providers":[{"id":"ChIJ...","name":"...","specialty":"...","type":"clinic","address":"...","phone":"...","fax":null,"email":null,"hours":null,"distanceMiles":0.0,"insurance":{"status":"verify","note":"Call to verify coverage"},"providers":[],"languages":["English"],"rating":null,"reviewCount":null,"website":null,"bookingUrl":null,"bookingNote":"Call to schedule"}],"meta":{"condition":"...","insurance":"...","location":"...","summary":"..."}}`;

      const userMsg = `Patient profile:\n- Condition: ${profile.condition || 'autoimmune condition'}\n- Insurance: ${profile.insurance || 'unknown'}\n- Location: ${locStr}\n\nGoogle Places providers:\n${providerContext}`;

      const result = await callAnthropic(FIND_CARE_SYSTEM, userMsg);

      // 5. Direct merge of Places factual data by place id — never trust Claude for these
      const enrichedById = {};
      enriched.forEach(e => { enrichedById[e.pl.id] = e; });
      if (Array.isArray(result.providers)) {
        result.providers = result.providers.map(p => {
          const e = enrichedById[p.id];
          if (!e) return p;
          const pl = e.pl;
          return {
            ...p,
            name: pl.displayName?.text || p.name,
            address: pl.formattedAddress || p.address,
            phone: pl.nationalPhoneNumber || p.phone || null,
            website: e.website || p.website || null,
            rating: pl.rating ?? p.rating ?? null,
            reviewCount: pl.userRatingCount ?? p.reviewCount ?? null,
            hours: pl.regularOpeningHours?.weekdayDescriptions?.join(' | ') || p.hours || null,
            distanceMiles: e.distanceMiles ?? p.distanceMiles,
            placeId: pl.id || null,
          };
        });
      }

      // Sort by rating high → low; unrated providers go to the bottom
      if (Array.isArray(result.providers)) {
        result.providers.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
      }

      result.meta = { condition: profile.condition, insurance: profile.insurance, location: locStr, ...result.meta };

      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      console.error('Agent 1 error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // POST /Ally/api/agent2 — Booking Agent (partner's work)
  if (req.method === 'POST' && pathname === '/Ally/api/agent2') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const provider = body.provider || body;
      const providerId = provider.id || body.providerId || 'unknown-provider';
      const providerName = provider.name || body.providerName || 'Unknown provider';
      const location = body.location || body.meta?.location || 'unknown location';
      const condition = body.condition || body.meta?.condition || null;

      if (!providerName || providerName === 'Unknown provider') {
        throw new Error('providerName is required');
      }

      const userMessage =
        `Find publicly self-bookable appointment openings for:\n` +
        `- Provider: ${providerName}\n` +
        `- Address: ${provider.address || 'not provided'}\n` +
        `- Phone: ${provider.phone || 'not provided'}\n` +
        `- Location: ${location}\n` +
        `- Specialty: ${provider.specialty || 'not provided'}\n` +
        `${condition ? `- Visit type: ${condition}\n` : ''}` +
        `- Search date: ${new Date().toISOString()}`;

      const result = await callAnthropic(
        AGENT2_SYSTEM,
        userMessage,
        process.env.AGENT2_API_KEY || process.env.ANTHROPIC_API_KEY,
      );
      result.providerId = providerId;
      result.providerName = providerName;
      result.slots = Array.isArray(result.slots) ? result.slots : [];
      result.meta = {
        location,
        searchedAt: new Date().toISOString(),
        disclaimer: 'Availability may change; verify before booking',
        ...result.meta,
      };

      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      console.error('Agent 2 error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // POST /Ally/api/agent3 — Ask Your Doctor About
  if (req.method === 'POST' && pathname === '/Ally/api/agent3') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { symptoms, treatments, profile } = JSON.parse(Buffer.concat(chunks).toString());

      const symLines = (symptoms || []).map(s => `- ${s.name} (${s.severity === 3 ? 'Significant' : s.severity === 2 ? 'Moderate' : 'Mild'})`).join('\n');
      const treatLines = (treatments || []).map(t => `- ${t.name} (${t.type || 'Medication'}) — ${t.status === 'working' ? 'Working well' : t.status === 'partial' ? 'Partially working' : t.status === 'not-working' ? 'Not working' : 'Too early to tell'}${t.sideEffects ? ', side effects noted' : ''}`).join('\n');
      const condLine = Array.isArray(profile?.conditions) ? profile.conditions.join(', ') : (profile?.condition || 'autoimmune condition');

      const userMessage = `Patient profile:\n- Diagnosis: ${condLine}\n\nSymptoms:\n${symLines || 'None logged'}\n\nTreatments:\n${treatLines || 'None logged'}`;

      const result = await callAnthropic(
        `You are Ally's Appointment Prep agent — a specialist in helping patients with autoimmune conditions advocate for themselves in appointments.

Your job is NOT to list questions per symptom. Instead, identify CARE GAPS — specific moments where this patient's experience isn't being fully addressed by their current care. A care gap is something they're living with that their treatment plan hasn't resolved, explained, or even acknowledged.

Name each gap from the PATIENT'S perspective — the concern they feel but can't articulate. Then give them 2–3 questions that hand them the language to raise it.

ALWAYS respond with valid JSON only — no markdown, no explanation, no extra text:
{
  "gaps": [
    {
      "condition": "Exact condition name from the patient's diagnosis list this gap relates to",
      "title": "3–5 word topic label drawn from the patient's actual data (e.g. 'Hydroxychloroquine & fatigue' or 'Joint pain management')",
      "why": "One short plain sentence, max 12 words, no jargon",
      "questions": [
        "Should we check my T3 for lingering fatigue?",
        "Is my dose actually right for me?"
      ]
    }
  ]
}

Rules:
- Identify 3–5 gaps total. Quality over quantity.
- Gaps must come directly from the patient's data — no generic advice
- condition: exactly one diagnosis from the patient's list — whichever this gap most directly relates to
- title: 3–5 words max. A specific topic label — not a complaint or gap description. Use the patient's actual diagnosis name, medication name, or symptom name.
  - Bad: "Still tired on medication" or "No treatment plan yet" (these describe gaps, not topics)
  - Bad: "Palpitations" alone (too bare) or "Cardiovascular manifestations" (jargon)
  - Good: "Hydroxychloroquine & fatigue", "Joint pain management", "Understanding your Lupus diagnosis"
- why: One sentence, 12 words max, no medical jargon. What's wrong in plain English.
  - Bad: "Your levothyroxine therapy may require titration given persistent symptomatology."
  - Good: "Your medication isn't fully controlling your fatigue yet."
- Prioritize: treatments not working, significant-severity symptoms, side effects with no detail
- Questions are short (under 15 words), patient-voiced, specific — not form-language
- If symptoms are few, focus on monitoring, dose optimization, and next steps
- Never output anything outside the JSON`,
        userMessage,
        process.env.AGENT3_API_KEY || process.env.ANTHROPIC_API_KEY,
      );
      result.gaps = Array.isArray(result.gaps) ? result.gaps : [];
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      console.error('Agent 3 error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // POST /Ally/api/agent-coverage — Financial Aid per Treatment
  if (req.method === 'POST' && pathname === '/Ally/api/agent-coverage') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { treatmentName, profile } = JSON.parse(Buffer.concat(chunks).toString());

      const condLine = Array.isArray(profile?.conditions) ? profile.conditions.join(', ') : (profile?.condition || 'autoimmune condition');
      const userMessage = `Find financial assistance options for: ${treatmentName}\nPatient diagnosis: ${condLine}\nInsurance: ${profile?.insurance || 'unknown'}`;

      const result = await callAnthropic(
        `You are Ally's Coverage Agent — a specialist in finding financial assistance for patients with autoimmune conditions in the United States.

Given a specific treatment or medication, find real financial assistance options including manufacturer patient assistance programs, copay cards, nonprofit grants, and insurance coverage tips.

ALWAYS respond with valid JSON only — no markdown, no explanation, no extra text — in this exact structure:
{
  "options": [
    {
      "name": "Program or resource name",
      "type": "Manufacturer PAP | Copay Card | Nonprofit Grant | Insurance Tip | General Resource",
      "description": "What it offers and how it helps",
      "eligibility": "Brief eligibility criteria",
      "url": "Real website URL or null",
      "note": "Important caveat or null"
    }
  ],
  "summary": "One sentence overview of what financial help is available for this treatment"
}

Rules:
- Include 3-6 options
- Only include programs that genuinely exist for this medication or condition
- If the treatment is a generic medication with no PAP, say so and suggest alternatives
- Be honest about eligibility — don't suggest programs the patient likely won't qualify for
- Never output anything outside the JSON`,
        userMessage,
        process.env.COVERAGE_API_KEY || process.env.ANTHROPIC_API_KEY,
      );
      result.options = Array.isArray(result.options) ? result.options : [];
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      console.error('Coverage agent error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }


  // POST /Ally/api/agent-resources — Condition Research Finder
  if (req.method === 'POST' && pathname === '/Ally/api/agent-resources') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { conditions } = JSON.parse(Buffer.concat(chunks).toString());

      const condList = Array.isArray(conditions) ? conditions.filter(c => c !== 'Not sure') : [];
      if (!condList.length) {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ resources: [], interactions: [] }));
        return;
      }

      const userMessage = `Patient diagnoses: ${condList.join(', ')}`;

      const result = await callAnthropic(
        `You are Ally's Research Agent — a specialist in finding peer-reviewed medical research for patients with autoimmune conditions.

Given a patient's diagnoses, return trusted peer-reviewed research sources and educational resources.

URL RULES — use real, stable URLs for each source type:
- NIH condition pages (preferred): https://www.niams.nih.gov/health-topics/CONDITION or https://www.niddk.nih.gov/health-information/CONDITION or https://www.nhlbi.nih.gov/health/CONDITION
- MedlinePlus: https://medlineplus.gov/CONDITION.html
- CDC: https://www.cdc.gov/CONDITION/
- Major medical centers (Mayo Clinic, Johns Hopkins, Cleveland Clinic): use their real condition/article URLs you are confident exist
- PubMed articles: use a real PMID you are confident about — https://pubmed.ncbi.nlm.nih.gov/PMID/ — or if unsure of the exact PMID, use a search URL: https://pubmed.ncbi.nlm.nih.gov/?term=CONDITION+TOPIC+review
- DOI links: https://doi.org/REAL_DOI only if you are confident the DOI is correct
- Never fabricate a URL — if unsure, use a PubMed search URL rather than guessing a specific article ID

ALWAYS respond with valid JSON only — no markdown, no explanation:
{
  "resources": [
    {
      "title": "What this research or resource covers (descriptive, patient-friendly)",
      "source": "e.g. 'PubMed · NCBI', 'NIH · NIAMS', 'NIH · NIDDK'",
      "summary": "1-2 sentences: what this covers and why it matters for this patient",
      "url": "Real URL to the actual source — NIH page, MedlinePlus, CDC, or a specific PubMed article you are confident about",
      "condition": "Exact condition name from the input list",
      "type": "Review article | Clinical guideline | Patient education | Research database"
    }
  ],
  "interactions": [
    {
      "title": "How the two conditions relate or overlap",
      "source": "e.g. 'PubMed · NCBI'",
      "summary": "1-2 sentences on the connection: shared mechanisms, comorbidity research, or overlapping treatment approaches",
      "url": "URL to a real source covering both conditions — a PubMed article or search URL for the intersection",
      "conditions": ["Condition A", "Condition B"],
      "type": "Comorbidity research | Shared mechanisms | Multi-condition management"
    }
  ]
}

Rules:
- 3-4 resources per condition — mix of authoritative patient education (NIH, MedlinePlus) and peer-reviewed research when you can link to a real specific article
- interactions: only if 2+ diagnoses; show how the conditions relate (shared autoimmune pathways, common comorbidity research, overlapping symptom management). Empty array [] if only one condition.
- Keep titles and summaries plain — written for a patient, not a clinician
- Never output anything outside the JSON`,
        userMessage,
        process.env.RESOURCES_API_KEY || process.env.ANTHROPIC_API_KEY,
      );

      result.resources = Array.isArray(result.resources) ? result.resources : [];
      result.interactions = Array.isArray(result.interactions) ? result.interactions : [];
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(result));
    } catch (err) {
      console.error('Resources agent error:', err.message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // Static file serving
  if (pathname === '/Ally') { res.writeHead(302, { Location: '/Ally/' }); return res.end(); }
  pathname = pathname.replace(/^\/Ally\//, '/');
  const file = resolve(root, `.${pathname.endsWith('/') ? pathname + 'index.html' : pathname}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403); return res.end(); }
  try {
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(process.env.PORT || 4173, '0.0.0.0', () => console.log(`Ally: http://0.0.0.0:${process.env.PORT || 4173}/Ally/`));
