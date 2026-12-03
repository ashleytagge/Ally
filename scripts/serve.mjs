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
  slc: 'Salt Lake City, UT',
  denver: 'Denver, CO',
  phoenix: 'Phoenix, AZ',
};

// --- Agent 1 system prompt ---
// --- Condition → NPI taxonomy mapping (primary + secondary for diversity) ---
const CONDITION_TAXONOMY = [
  { keys: ['hashimoto', 'hypothyroid', 'thyroid', 'graves', 'hyperthyroid'], primary: 'Endocrinology', secondary: ['Internal Medicine'] },
  { keys: ['lupus', 'sle'], primary: 'Rheumatology', secondary: ['Internal Medicine'] },
  { keys: ['rheumatoid arthritis', 'psoriatic arthritis', 'ankylosing spondylitis', 'sjogren', 'scleroderma', 'vasculitis', 'inflammatory arthritis'], primary: 'Rheumatology', secondary: ['Internal Medicine'] },
  { keys: ['multiple sclerosis', 'myasthenia gravis', 'neuromyelitis optica', 'transverse myelitis'], primary: 'Neurology', secondary: ['Internal Medicine'] },
  { keys: ['crohn', 'ulcerative colitis', 'inflammatory bowel', 'celiac', 'ibd'], primary: 'Gastroenterology', secondary: ['Internal Medicine'] },
  { keys: ['psoriasis', 'vitiligo', 'dermatomyositis', 'pemphigus'], primary: 'Dermatology', secondary: ['Rheumatology'] },
  { keys: ["addison", 'type 1 diabetes', 'type i diabetes', 'autoimmune diabetes'], primary: 'Endocrinology', secondary: ['Internal Medicine'] },
  { keys: ['fibromyalgia', 'mixed connective tissue', 'antiphospholipid'], primary: 'Rheumatology', secondary: ['Internal Medicine'] },
];

function conditionToTaxonomies(condition) {
  const lower = (condition || '').toLowerCase();
  for (const { keys, primary, secondary } of CONDITION_TAXONOMY) {
    if (keys.some(k => lower.includes(k))) return [primary, ...secondary];
  }
  return ['Internal Medicine', 'Family Medicine'];
}

function parseLocStr(str) {
  const i = str.lastIndexOf(',');
  if (i < 0) return { city: str.trim(), state: '' };
  const city = str.slice(0, i).trim();
  const state = str.slice(i + 1).trim().split(/\s+/)[0];
  return { city, state };
}

async function npiQuery(city, state, taxonomy, limit = 10) {
  const q = new URLSearchParams({ version: '2.1', enumeration_type: 'NPI-2', taxonomy_description: taxonomy, city, state, limit: String(limit) });
  const r = await fetch(`https://npiregistry.cms.hhs.gov/api/?${q}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`NPI ${r.status}`);
  const j = await r.json();
  return j.results || [];
}

function npiToSummaryLine(r) {
  const name = r.basic?.organization_name || '(unnamed)';
  const addr = r.addresses?.find(a => a.address_purpose === 'LOCATION') || r.addresses?.[0] || {};
  const phone = addr.telephone_number || 'unknown';
  const fax = addr.fax_number || 'none';
  const street = [addr.address_1, addr.address_2].filter(Boolean).join(', ');
  const loc = `${addr.city || ''}, ${addr.state || ''} ${(addr.postal_code || '').slice(0, 5)}`.trim();
  const tax = r.taxonomies?.find(t => t.primary)?.desc || r.taxonomies?.[0]?.desc || 'Healthcare';
  return `NPI#${r.number} | "${name}" | ${tax} | ${street}, ${loc} | Phone: ${phone} | Fax: ${fax}`;
}

// Extract website directly from NPI endpoints field (most reliable — no scraping)
function npiWebsite(r) {
  for (const ep of (r.endpoints || [])) {
    const url = ep.endpoint || '';
    if (/^https?:\/\//i.test(url)) return url.split('?')[0];
  }
  return null;
}

// Search DuckDuckGo HTML results page — fallback when NPI has no website
async function ddgSearchWebsite(name, city, state) {
  // Try two query strategies: quoted exact name, then unquoted
  const queries = [
    `"${name}" ${city} ${state} official site`,
    `${name} ${city} ${state} healthcare`,
  ];
  for (const query of queries) {
    try {
      const q = encodeURIComponent(query);
      const r = await fetch(`https://html.duckduckgo.com/html/?q=${q}`, {
        signal: AbortSignal.timeout(6000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
          'DNT': '1',
        },
      });
      if (!r.ok) continue;
      const html = await r.text();
      // Multiple patterns for DDG HTML result URLs
      const patterns = [
        /uddg=(https?[^&"\s]+)/,
        /href="(https?:\/\/(?!duckduckgo\.com)[^"]+)"[^>]*class="[^"]*result/,
        /class="[^"]*result[^"]*"[^>]*href="(https?:\/\/(?!duckduckgo\.com)[^"]+)"/,
        /<a[^>]+href="(https?:\/\/(?!duckduckgo\.com)[^"?]+)/,
      ];
      for (const pat of patterns) {
        const m = html.match(pat);
        if (m) {
          const url = pat.source.includes('uddg') ? decodeURIComponent(m[1]) : m[1];
          if (/^https?:\/\//i.test(url) && !url.includes('duckduckgo')) return url.split('?')[0];
        }
      }
    } catch { continue; }
  }
  return null;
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


// Google Places API (New) — gets website, phone, hours, rating for a provider
async function googlePlacesEnrich(name, city, state) {
  const apiKey = process.env.GOOGLE_PLACES_KEY;
  if (!apiKey) { console.error('[Places] GOOGLE_PLACES_KEY not set!'); return null; }
  try {
    // Step 1: Text Search (New API)
    const textQuery = `${name} ${city} ${state}`;
    console.log('[Places] Searching:', textQuery);
    const searchRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.rating,places.userRatingCount',
      },
      body: JSON.stringify({ textQuery, maxResultCount: 1 }),
    });
    const rawText = await searchRes.text();
    if (!searchRes.ok) {
      console.error('[Places] Text Search failed:', searchRes.status, rawText);
      return null;
    }
    const searchData = JSON.parse(rawText);
    console.log('[Places] Raw response:', rawText.slice(0, 300));
    if (!searchData.places?.length) { console.log('[Places] No places found for:', textQuery); return null; }
    const place = searchData.places[0];
    const placeId = place.id;
    const rating = place.rating ?? null;
    const reviewCount = place.userRatingCount ?? null;

    // Step 2: Place Details (New API)
    const detailRes = await fetch(`https://places.googleapis.com/v1/places/${placeId}`, {
      signal: AbortSignal.timeout(8000),
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'websiteUri,nationalPhoneNumber,regularOpeningHours',
      },
    });
    if (!detailRes.ok) {
      console.error('[Places] Details failed:', detailRes.status);
      return { rating, reviewCount };
    }
    const detail = await detailRes.json();
    return {
      website: detail.websiteUri || null,
      phone: detail.nationalPhoneNumber || null,
      hours: detail.regularOpeningHours?.weekdayDescriptions?.join(' | ') || null,
      rating,
      reviewCount,
    };
  } catch (e) {
    console.error('[Places] Error:', e.message);
    return null;
  }
}

// --- Agent 2 system prompt ---
// This prompt and endpoint are intentionally independent of Agent 1.
const AGENT2_SYSTEM = `You are a healthcare appointment availability assistant.

Given a provider and location, find publicly available appointment openings that a patient could schedule themselves.

Return valid JSON only — no markdown, no explanation, no extra text — in this exact structure:
{
  "providerId": "id supplied in the request",
  "providerName": "provider name",
  "slots": [
    {
      "date": "YYYY-MM-DD",
      "time": "h:mm AM",
      "timezone": "America/Denver",
      "mode": "in_person|telehealth",
      "bookingUrl": "https://...",
      "note": "Short scheduling note"
    }
  ],
  "meta": {
    "location": "as given",
    "searchedAt": "ISO 8601 timestamp",
    "disclaimer": "Availability may change; verify before booking"
  }
}

Rules:
- Only include appointments that are publicly described as open or directly self-bookable.
- Never invent availability, appointment URLs, provider information, or a date.
- If you cannot verify a provider or live openings, return "slots": [].
- Include at most 10 of the soonest openings.
- Use the timezone for the requested location.
- mode must be exactly in_person or telehealth.
- bookingUrl may be null when no direct booking link is available.
- Do not include personal or sensitive user information.
- Never output anything outside the JSON`;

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
      max_tokens: 4096,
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
  // Strip possible markdown code fences
  const clean = text.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(clean);
}

// --- HTTP server ---
http.createServer(async (req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);

  // POST /Ally/api/agent1 — Resource Finder
  if (req.method === 'POST' && pathname === '/Ally/api/agent1') {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { profile } = JSON.parse(Buffer.concat(chunks).toString());

      const locStr = locationMap[profile.location] || profile.location || 'Salt Lake City, UT';
      const { city, state } = parseLocStr(locStr);
      const taxonomies = conditionToTaxonomies(profile.condition);

      // 1. Query NPI for primary + secondary taxonomies in parallel, merge & deduplicate
      const npiArrays = await Promise.all(
        taxonomies.map(t => npiQuery(city, state, t, 10).catch(() => []))
      );
      const seen = new Set();
      let npiResults = [];
      for (const arr of npiArrays) {
        for (const r of arr) {
          if (!seen.has(r.number)) { seen.add(r.number); npiResults.push(r); }
        }
      }
      npiResults = npiResults.slice(0, 10);
      if (npiResults.length === 0) throw new Error(`No providers found for ${taxonomies[0]} in ${city}, ${state}`);

      // 2. For each clinic: Google Places (website/rating/hours/phone) + NPI site scrape — all parallel
      const enriched = await Promise.all(npiResults.map(async r => {
        const orgName = r.basic?.organization_name || '';
        const npiSite = npiWebsite(r);
        const [places, siteText] = await Promise.all([
          googlePlacesEnrich(orgName, city, state),
          scrapeText(npiSite),
        ]);
        const websiteUrl = places?.website || npiSite || null;
        console.log('[Places]', orgName, '->', JSON.stringify(places));
        return { r, websiteUrl, siteText, places };
      }));

      // 3. Build combined NPI + website context for Claude
      const providerContext = enriched.map(({ r, websiteUrl, siteText, places }) => {
        const base = npiToSummaryLine(r);
        const urlPart = websiteUrl ? `\n  Website: ${websiteUrl}` : '';
        const placesPart = places ? [
          places.rating != null ? `\n  Google rating: ${places.rating} (${places.reviewCount ?? '?'} reviews)` : '',
          places.phone ? `\n  Google phone: ${places.phone}` : '',
          places.hours ? `\n  Google hours: ${places.hours}` : '',
        ].join('') : '';
        const textPart = siteText ? `\n  Website content (extract hours/doctors/insurance/booking from this): "${siteText}"` : '';
        return base + urlPart + placesPart + textPart;
      }).join('\n\n');

      const FIND_CARE_SYSTEM = `You are Ally's Find Care agent. You have REAL, VERIFIED data from the US NPI Registry plus scraped website content. Format these into Ally's provider objects.

RULES — NPI is ground truth for identity; website content is ground truth for details:
- id: "npi-{NPI_number}"
- name: Copy organization name EXACTLY from NPI data
- address: Copy EXACTLY from NPI data
- phone: Use "Google phone" from the data if present (most reliable); otherwise use phone from website content; otherwise copy from NPI
- fax: Copy from NPI or null
- specialty: Expand the taxonomy (e.g. "Endocrinology", "Rheumatology & Autoimmune")
- type: "clinic" for multi-provider groups, "specialist" for single-specialty, "functional" for integrative/holistic, "support" for support groups
- hours: Use "Google hours" from the data if present; otherwise extract from website content if clearly stated; otherwise null
- distanceMiles: Estimate from city center
- insurance: Determine status by checking website content against the patient's insurance:
  * If the patient's insurer name appears in the website content (fuzzy match — "Blue Cross", "BCBS", "BlueCross Blue Shield" all match "Blue Cross Blue Shield"; "United", "UHC", "UnitedHealthcare" all match "United"; etc.) → status = "in_network", note = "Listed on provider website · Call to confirm your specific plan is covered"
  * If the website clearly lists accepted insurance plans but the patient's insurer is NOT among them → status = "out_of_network", note = "Not found in provider's listed plans · Call to confirm before booking"
  * If the website has no insurance information at all → status = "verify", note = "No insurance info on website · Call to verify network status"
- providers: Extract individual doctor names and roles from website content ONLY — do NOT invent names. If the website lists no doctors, return []
- website: Use the website URL provided if present; otherwise null
- rating: Use the "Google rating" value from the data if present (e.g. 4.3); otherwise null. Never invent ratings.
- reviewCount: Use the review count from "Google rating" line in the data (e.g. 127); otherwise null. Never invent.
- languages: Extract from website if mentioned; otherwise ["English"]
- bookingUrl: If the website content contains a direct booking link, extract the full URL. Look for: Zocdoc, MyChart, Healow, athenahealth, drchrono, AdvancedMD, "book online", "schedule online", "request an appointment", "schedule a visit" with a URL nearby. Return the full https:// URL or null if none found.
- bookingNote: "Book online" if bookingUrl was found, otherwise "Call to schedule"
- email: Extract from website if present; otherwise null
- meta.summary: Warm 1–2 sentences as Ally ("I found…"), noting results are verified providers from NPI Registry

Sort by distanceMiles ascending. Include ALL providers from the NPI data provided.

ALWAYS respond with valid JSON only — no markdown, no explanation:
{"providers":[{"id":"npi-...","name":"...","specialty":"...","type":"clinic","address":"...","phone":"...","fax":null,"email":null,"hours":null,"distanceMiles":0.0,"insurance":{"status":"verify","note":"Call to verify network status"},"providers":[],"languages":["English"],"rating":null,"reviewCount":null,"website":null,"bookingUrl":null,"bookingNote":"Call to schedule"}],"meta":{"condition":"...","insurance":"...","location":"...","summary":"..."}}`;

      const userMsg = `Patient profile:\n- Condition: ${profile.condition || 'autoimmune condition'}\n- Insurance: ${profile.insurance || 'unknown'}\n- Location: ${locStr}\n\nVERIFIED NPI Registry providers (copy name/address exactly; extract all details from website content):\n${providerContext}`;

      const result = await callAnthropic(FIND_CARE_SYSTEM, userMsg);

      // Merge Places data directly — don't trust Claude to relay factual fields
      const placesByNpi = {};
      enriched.forEach(({ r, places, websiteUrl }) => {
        placesByNpi[`npi-${r.number}`] = { places, websiteUrl };
      });
      if (Array.isArray(result.providers)) {
        result.providers = result.providers.map(p => {
          const e = placesByNpi[p.id];
          if (!e) return p;
          return {
            ...p,
            rating: e.places?.rating ?? p.rating ?? null,
            reviewCount: e.places?.reviewCount ?? p.reviewCount ?? null,
            website: e.websiteUrl || p.website || null,
            phone: e.places?.phone || p.phone || null,
            hours: e.places?.hours || p.hours || null,
          };
        });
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
