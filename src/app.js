import { conditions, insurers, locations, providers, resources, demoProfile } from './data.js';
import { fetchConditionResources } from './agentResources.js';
import { Tour } from './tour.js';
import { askAlly } from './agent1.js';
import { findAppointmentSlots } from './agent2.js';
import { askDoctor } from './agent3.js';
import { fetchCoverage } from './agentCoverage.js';
import { initialFilters, findProviders, networkLabel, distance, readState } from './model.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
let session = readState({ getItem: () => null });
let view = 'welcome';

// --- Tour state ---
let _activeTour = null;
let _tourStep = 0;
let _tourSavedSession = null;
let _tourSavedAskState = null;
let _tourSavedAskResults = null;
let filters = initialFilters();
let comparison = [];
let resourceQuery = '';
let resourceTopic = 'all';
let resourcesCache = { results: null, loading: false, error: null };
let resourcesTab = 'all';
let savedQuestionsTab = 'all';
const aiCache = {};
let searchSuggestions = [];
const LOADING_MSGS = [
  'ally AI is finding care options for you…',
  'Searching for specialists near you…',
  'Matching providers to your diagnosis…',
  'Looking for highly rated care in your area…',
  'Reviewing options tailored to your needs…',
  'Almost there, gathering your results…',
];
let _loadingMsgIdx = 0;
let _loadingInterval = null;
function startLoadingMessages() {
  _loadingMsgIdx = 0;
  clearInterval(_loadingInterval);
  _loadingInterval = setInterval(() => {
    const el = document.getElementById('provider-loading-msg');
    if (!el) { clearInterval(_loadingInterval); return; }
    _loadingMsgIdx++;
    if (_loadingMsgIdx >= LOADING_MSGS.length) { clearInterval(_loadingInterval); return; }
    el.textContent = LOADING_MSGS[_loadingMsgIdx];
  }, 4000);
}
function stopLoadingMessages() { clearInterval(_loadingInterval); }
let askDoctorState = 'idle'; // 'idle' | 'loading' | 'done' | 'error'
let askDoctorResults = null;
let askDoctorError = null;
function getAIState(cond) { const k = cond || focusedCondition(); return aiCache[k] || { results: null, loading: false, error: null }; }
let agentProviderCache = {};
const bookingCache = {};
let activeCondition = null;
function focusedCondition() {
  if (!session.profile) return '';
  const list = Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean);
  return activeCondition && list.includes(activeCondition) ? activeCondition : (list[0] || '');
}
function findCareCondition() {
  // Uses the Find Care filter dropdown, not the dashboard pills
  const conds = session.profile ? (Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean)) : [];
  return filters.diagnosis !== 'all' ? filters.diagnosis : (conds[0] || '');
}
function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diff = now - d;
  if (diff < 86400000 && d.getDate() === now.getDate()) return 'Today';
  if (diff < 172800000 && now.getDate() - d.getDate() === 1) return 'Yesterday';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return months[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== now.getFullYear() ? ', ' + d.getFullYear() : '');
}
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icons = {
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  book: '<path d="M12 5c-3-2-7-2-10 0v15c3-2 7-2 10 0 3-2 7-2 10 0V5c-3-2-7-2-10 0Zm0 0v15"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4Z"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  leaf: '<path d="M20 3C9 1 1 8 5 16s17 3 15-13ZM4 21 16 8"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  external: '<path d="M14 3h7v7m0-7L10 14m0-10H4v16h16v-6"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><line x1="8.5" y1="8.5" x2="15.5" y2="15.5"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87m-4-12a4 4 0 0 1 0 7.75"/>',
  edit: '<path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>',
};
const icon = name => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.heart}</svg>`;
const brand = `<span class="brand-mark" aria-hidden="true">${icon('leaf')}</span><span class="wordmark">ally</span>`;
const options = (items, current) => items.map(v => `<option ${v === current ? 'selected' : ''}>${escape(v)}</option>`).join('');
function persist() {
  try { sessionStorage.setItem('ally-session-v1', JSON.stringify(session)); }
  catch { toast('Session storage is unavailable. Your changes will last until you reload.'); }
}
let toastTimeout;
function toast(message) { const el = document.querySelector('#toast'); el.textContent = message; el.classList.add('visible'); clearTimeout(toastTimeout); toastTimeout = setTimeout(() => el.classList.remove('visible'), 4000); }
function navigate(next) {
  view = next; filters = initialFilters(); render(); window.scrollTo(0, 0); document.querySelector('h1')?.focus();
}
function prefetchAllConditions() {
  if (!session.profile) return;
  const conds = Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean);
  conds.forEach(c => fetchAIForCondition(c));
  fetchResources();
}
async function fetchAIForCondition(cond) {
  if (!cond) return;
  const existing = aiCache[cond];
  if (existing && (existing.loading || existing.results)) return;
  aiCache[cond] = { results: null, loading: true, error: null };
  render();
  startLoadingMessages();
  try {
    const results = await askAlly({ ...session.profile, condition: cond });
    stopLoadingMessages();
    aiCache[cond] = { results, loading: false, error: null };
    if (results?.providers?.length) {
      const seen = new Set(); const sugs = [];
      for (const p of results.providers) {
        if (p.specialty && !seen.has(p.specialty)) { seen.add(p.specialty); sugs.push(p.specialty); }
      }
      searchSuggestions = sugs;
    }
  } catch (err) {
    stopLoadingMessages();
    aiCache[cond] = { results: null, loading: false, error: err.message };
    console.error('Agent 1:', err);
  }
  render();
}
function switchCondition(cond) {
  activeCondition = cond;
  render();
}
function showDialog(content) { dialog.innerHTML = `<button class="icon-button dialog-close" data-action="close" aria-label="Close dialog">${icon('close')}</button>${content}`; dialog.showModal(); }
function renderKeepScroll() {
  const sy = window.scrollY;
  render();
  requestAnimationFrame(() => window.scrollTo(0, sy));
}
function render() {
  if (view === 'welcome') { app.innerHTML = `<div class="welcome-shell"><header class="welcome-topnav"><button class="brand" data-action="home" aria-label="ally home">${brand}</button></header><main id="main" tabindex="-1">${welcome()}</main></div>`; return; }
  app.innerHTML = `<div class="shell"><aside class="sidebar"><button class="brand" data-action="home" aria-label="ally home">${brand}</button><div class="sidebar-caption">Your care, a little clearer.</div><nav aria-label="Main navigation">${[['dashboard', 'grid', 'My care'], ['providers', 'search', 'Find care'], ['saved', 'bookmark', 'Saved providers'], ['saved-suggestions', 'leaf', 'Saved questions'], ['resources', 'book', 'Learn about my diagnoses']].map(([v, i, label]) => `<button data-view="${v}" ${view === v ? 'aria-current="page"' : ''}>${icon(i)}<span>${label}</span>${v === 'saved' ? `<span class="nav-count">${session.saved.length}</span>` : v === 'saved-suggestions' ? `<span class="nav-count">${(session.savedSuggestions || []).length}</span>` : ''}</button>`).join('')}</nav><div class="sidebar-bottom"><button class="text-button" data-action="about">About this prototype ${icon('external')}</button></div></aside><div class="workspace"><header class="topbar"><div class="topbar-right"><button class="text-button topbar-edit-prefs" data-action="profile">Edit preferences</button><button class="profile-button" data-action="profile" aria-label="Edit your care preferences">${icon('leaf')}</button></button></div></header><main id="main" tabindex="-1">${view === 'dashboard' ? dashboard() : view === 'resources' ? resourcePage() : view === 'saved-suggestions' ? savedSuggestionsPage() : directory()}</main><footer><span>ally helps you navigate care. It does not provide medical advice.</span></footer></div></div>${comparison.length ? compareBar() : ''}`;
  document.title = `ally · ${ {dashboard: 'My care', providers: 'Find care', saved: 'Saved providers', 'saved-suggestions': 'Saved questions', resources: 'Learn about my diagnoses'}[view] }`;
}
function botanical() {
  return `<svg class="botanical" viewBox="0 0 360 340" fill="none" aria-hidden="true"><circle cx="183" cy="169" r="131" fill="#e3e9da"/><circle cx="223" cy="128" r="82" fill="#d9e3cf"/><path d="M170 301c8-71 21-133 57-222M179 241c-35-17-55-43-68-76M194 192c28-12 57-23 84-57" stroke="#5d7b5e" stroke-width="2"/><path d="M215 109c-15-51 27-74 48-70 6 34-8 60-48 70ZM200 157c-36-20-36-62-13-80 23 20 28 47 13 80ZM198 180c44 4 75-15 81-45-36-13-65 5-81 45ZM178 236c-41-3-68-30-65-66 36 4 59 29 65 66ZM178 257c46 9 80-4 92-34-34-20-70-6-92 34Z" fill="#99af88"/><path d="M215 109c10-11 25-23 36-46M200 157c-5-28-9-44-13-61M198 180c30-12 46-19 68-34M178 236c-27-24-42-42-55-58M178 257c31-10 50-15 78-26" stroke="#5d7b5e" stroke-width="1.4"/><circle cx="89" cy="101" r="5" fill="#bdc9ad"/><circle cx="290" cy="238" r="4" fill="#bdc9ad"/></svg>`;
}
function welcome() {
  document.title = 'ally · A little clarity, a next step';
  return `<div class="welcome-hero"><div class="welcome-left">${botanical()}</div><div class="welcome-content"><h1 tabindex="-1">Meet <em>ally</em>. Your partner in autoimmune care.</h1><div class="welcome-feature-cards"><div class="welcome-feature-card"><div class="feature-icon-wrap">${icon('search')}</div><span>Find the right care</span></div><div class="welcome-feature-card"><div class="feature-icon-wrap">${icon('activity')}</div><span>Uncover the questions you didn't know to ask</span></div><div class="welcome-feature-card"><div class="feature-icon-wrap">${icon('book')}</div><span>Make sense of your diagnosis</span></div></div><div class="welcome-actions"><button class="primary" data-action="onboard">Get started</button><button class="secondary welcome-walkthrough" data-action="walkthrough">New here? Take a quick tour</button></div></div></div><p class="welcome-disclaimer">Prototype · Providers and availability are fictional · AI suggestions are not medical advice · Nothing is saved after your session</p>`;
}
function profileForm(edit = false) {
  const DEMO_DEFAULTS = { conditions: ['Hashimoto’s thyroiditis'], insurance: 'Select Health', location: 'provo' };
  const p = edit ? session.profile : DEMO_DEFAULTS;
  const diagChecks = conditions.map(c => {
    const sel = p?.conditions?.includes(c) ? ' checked' : '';
    return `<label class="check-label"><input type="checkbox" name="conditions" value="${escape(c)}"${sel}>${escape(c)}</label>`;
  }).join('');
  const insurOpts = `<option value="" disabled${!p?.insurance ? ' selected' : ''}></option>` +
    insurers.map(i => `<option value="${escape(i)}"${p?.insurance === i ? ' selected' : ''}>${escape(i)}</option>`).join('');
  const locOpts = `<option value="" disabled${!p?.location ? ' selected' : ''}></option>` +
    Object.entries(locations).map(([k, v]) => `<option value="${k}"${p?.location === k ? ' selected' : ''}>${v.label} · ${v.zip}</option>`).join('');
  showDialog(`<h2>Let’s start simply.</h2><form id="profile-form"><fieldset class="diagnosis-fieldset"><legend>My diagnoses <span class="small muted">(select all that apply)</span></legend><div class="diagnosis-checks">${diagChecks}</div></fieldset><label>Insurance company<select name="insurance" required>${insurOpts}</select></label><label>Location<select name="location" required>${locOpts}</select></label><div class="privacy-note">${icon('bookmark')}<span>Stored only in this browser session. No account, tracking, or AI service. Avoid entering personal medical information.</span></div><button class="primary full" type="submit">${edit ? 'Save preferences' : 'See my dashboard'} ${icon('arrow')}</button></form>`);
}
function banner() { return `<div class="sample-banner"><span class="sample-tag">DEMO DATA</span><p>All providers are fictional. Plan matches, distances, and appointment times are examples. <button data-action="about">How this works</button></p></div>`; }
function pageHeading(eyebrow, title, sub, action = '') { return `<div class="page-heading"><div>${eyebrow ? `<span class="eyebrow">${eyebrow}</span>` : ''}<h1 tabindex="-1">${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${action}</div>`; }
function careGaps(syms, treats) {
  const gapItems = [];
  syms.forEach(sym => {
    const severity = sym.severity === 3 ? 'Significant' : sym.severity === 2 ? 'Moderate' : 'Mild';
    gapItems.push({
      id: `sym-${sym.id}`,
      title: `${sym.name}: ${severity}`,
      detail: 'Ask which tests or next steps could help clarify this symptom.',
      question: `What could explain or help improve my ${sym.name.toLowerCase()}, which I rated ${severity.toLowerCase()}?`,
      diagnosis: focusedCondition(),
    });
  });
  treats.forEach(treat => {
    const status = treat.status === 'working' ? 'Working well' : treat.status === 'partial' ? 'Partly helpful' : treat.status === 'not-working' ? 'Not working' : 'Needs follow-up';
    gapItems.push({
      id: `treat-${treat.id}`,
      title: `${treat.name}: ${status}`,
      detail: status === 'Working well' ? 'Discuss what to monitor and whether the plan should continue.' : 'Discuss alternatives, dose changes, or side effects.',
      question: status === 'Working well' ? `What should I monitor while continuing ${treat.name}?` : `My ${treat.name} is ${status.toLowerCase()}. What alternatives or changes should we consider?`,
      diagnosis: focusedCondition(),
    });
  });
  return gapItems.slice(0, 6);
}
function dashboard() {
  const p = session.profile;
  const myProvs = session.myProviders || [];
  const syms = session.symptoms || [];
  const treats = session.treatments || [];
  const hasData = syms.length > 0 || treats.length > 0;
  const conds = Array.isArray(p.conditions) ? p.conditions : [p.condition];

  const prefStrip = `<section class="preferences" aria-label="Your care preferences"><div class="pref-diagnoses"><span>My diagnoses</span><div class="diagnosis-pills">${conds.map(c => `<span class="diagnosis-label">${escape(c)}</span>`).join('')}</div></div><div><span>My insurance</span><strong>${escape(p.insurance)}</strong></div><div><span>My area</span><strong>${locations[p.location].label}</strong></div></section>`;

  const providersCard = `<section class="dash-card" id="dash-providers">
    <div class="dash-card-head"><h2>My Current Providers</h2><button class="text-button" data-action="add-provider">${icon('plus')} Add provider</button></div>
    <div class="dash-insurance"><span class="eyebrow">INSURANCE</span><strong>${escape(p.insurance)}</strong></div>
    ${myProvs.length ? myProvs.map(pv => `<div class="dash-provider-item"><div class="dash-provider-info"><strong>${escape(pv.name)}</strong>${pv.office ? `<span class="prov-office">${escape(pv.office)}</span>` : ''}<span>${escape(pv.specialty)}${pv.inNetwork ? ' · <span class="in-network">In network</span>' : ''}</span></div><div class="dash-item-actions"><span class="dash-prov-tag">${pv.isCurrent ? 'Current' : 'Past'}</span><button class="icon-button" data-edit-provider="${escape(pv.id)}" aria-label="Edit ${escape(pv.name)}">${icon('edit')}</button><button class="icon-button" data-remove-provider="${escape(pv.id)}" aria-label="Remove ${escape(pv.name)}">${icon('close')}</button></div></div>`).join('') : `<div class="dash-empty">${icon('users')}<button class="text-button" data-view="providers">Don't have a provider yet? ${icon('arrow')}</button></div>`}
  </section>`;

  const symptomsCard = `<section class="dash-card" id="dash-symptoms">
    <div class="dash-card-head"><h2>My Symptoms</h2><button class="text-button" data-action="add-symptom">${icon('plus')} Add symptom</button></div>
    ${syms.length ? syms.map(sym => `<div class="dash-symptom-item"><div class="dash-sym-left"><span>${escape(sym.name)}</span>${sym.addedAt ? `<span class=\"item-since\">Since ${fmtDate(sym.addedAt)}</span>` : ""}${sym.severityHistory?.length ? `<span class=\"item-history-hint\">${sym.severityHistory.length} update${sym.severityHistory.length > 1 ? "s" : ""}</span>` : ""}</div><div class="dash-sym-right"><div class="severity-dots">${[1,2,3].map(n => `<span class="severity-dot${sym.severity >= n ? ' filled' : ''}"></span>`).join('')}</div><button class="icon-button" data-edit-symptom="${escape(sym.id)}" aria-label="Edit ${escape(sym.name)}">${icon('edit')}</button><button class="icon-button" data-remove-symptom="${escape(sym.id)}" aria-label="Remove ${escape(sym.name)}">${icon('close')}</button></div></div>`).join('') : `<div class="dash-empty">${icon('activity')}<p>Tracking your symptoms helps ally suggest better questions for your next appointment.</p></div>`}
  </section>`;

  const treatmentsCard = `<section class="dash-card dash-card-wide" id="dash-treatments">
    <div class="dash-card-head"><h2>My Treatments</h2><button class="text-button" data-action="add-treatment">${icon('plus')} Add treatment</button></div>
    ${treats.length ? `<div class="dash-treatments-grid">${treats.map(t => `<div class="dash-treatment-item"><div class="dash-treatment-top"><strong>${escape(t.name)}</strong><div class="dash-treat-actions"><button class="icon-button" data-edit-treatment="${escape(t.id)}" aria-label="Edit ${escape(t.name)}">${icon('edit')}</button><button class="icon-button" data-remove-treatment="${escape(t.id)}" aria-label="Remove ${escape(t.name)}">${icon('close')}</button></div></div><div class="treatment-meta"><span class="treatment-type">${escape(t.type || 'Medication')}</span>${t.addedAt ? `<span class=\"item-since\">Since ${fmtDate(t.addedAt)}</span>` : ""}${t.statusHistory?.length ? `<span class=\"item-history-hint\">${t.statusHistory.length} update${t.statusHistory.length > 1 ? "s" : ""}</span>` : ""}</div><div class="dash-treatment-status"><span class="status-badge status-${t.status || 'unknown'}">${t.status === 'working' ? 'Working' : t.status === 'partial' ? 'Partially' : t.status === 'not-working' ? 'Not working' : 'No update'}</span>${t.sideEffects ? `<span class="side-effects-flag" title="${t.sideEffectsDetail ? escape(t.sideEffectsDetail) : 'Side effects'}">Side effects${t.sideEffectsDetail ? ': ' + escape(t.sideEffectsDetail) : ' noted'}</span>` : ''}</div><button class="text-button aid-btn" data-action="find-aid" data-treatment="${escape(t.name)}">${icon('leaf')} Find coverage options</button></div>`).join('')}</div>` : `<div class="dash-empty">${icon('pill')}<p>Add medications, supplements, and other treatments you're currently following.</p></div>`}
  </section>`;

  const askDoctorSection = `<section class="dash-ask-doctor" id="dash-ask">
    <div class="dash-ask-head"><h2>Ask your doctor about</h2></div>
    ${askDoctorState === 'loading' ? `<div class="ai-loading" role="status" aria-live="polite"><div class="loading-pulse"></div><p>ally AI is reviewing your care profile and preparing questions…</p></div>` : askDoctorState === 'done' && askDoctorResults ? renderAskGroups(askDoctorResults) : askDoctorState === 'error' ? `<div class="ask-error"><p>Couldn't generate suggestions right now. <button class="text-button" data-action="run-ask-doctor">Try again</button></p></div>` : `<div class="dash-ask-trigger"><p class="dash-ask-ready">Based on your diagnosis${hasData ? ', symptoms, and treatments' : ''}, ally can suggest questions and topics to bring to your next appointment.</p><button class="primary" data-action="check-ask-doctor">${icon('activity')} Generate suggestions</button></div>`}
  </section>`;

  return `${prefStrip}${askDoctorSection}<div class="dash-cards" id="dash-cards"><div class="dash-grid">${providersCard}${symptomsCard}</div>${treatmentsCard}</div>`;
}

function providerCard(p, compact = false) {
  const saved = session.saved.includes(p.id);
  return `<article class="provider-card ${compact ? 'compact' : ''}"><div class="provider-top"><div class="avatar ${p.color}">${p.initials}</div><div class="provider-name"><h3>Dr. ${p.name}</h3><p>${p.specialty} <span>· Sample provider</span></p></div><button class="icon-button save ${saved ? 'is-saved' : ''}" data-save="${p.id}" aria-label="${saved ? 'Unsave' : 'Save'} Dr. ${p.name}" aria-pressed="${saved}">${icon('bookmark')}</button></div><div class="provider-facts">${p.rating ? `<span class="rating">★ ${p.rating}${p.reviewCount ? ` (${p.reviewCount})` : ''}</span>` : ''}<span class="network ${networkLabel(p, session.profile) === 'Sample plan match' ? 'match' : ''}">${icon('check')} ${networkLabel(p, session.profile)}</span><span>${icon('pin')} ${distance(p, session.profile)} mi · sample</span><span>${icon('clock')} ${p.days} days · sample</span></div>${!compact ? `<div class="provider-review"><strong>Most helpful review</strong><p>“${escape(p.reviews?.[0]?.text || 'Clear communication and time for questions.') }”</p></div>` : ''}<div class="provider-bottom"><label class="compare-check"><input type="checkbox" data-compare="${p.id}" ${comparison.includes(p.id) ? 'checked' : ''}> Compare</label><button class="text-button" data-provider="${p.id}">View profile ${icon('arrow')}</button></div></article>`;
}
function filterControls() {
  const userConds = Array.isArray(session.profile?.conditions) ? session.profile.conditions : [session.profile?.condition].filter(Boolean);
  const diagnosisOptions = [`<option value="all" ${filters.diagnosis === 'all' ? 'selected' : ''}>All diagnoses</option>`, ...userConds.map(c => `<option value="${escape(c)}" ${filters.diagnosis === c ? 'selected' : ''}>${escape(c)}</option>`)];
  return `<div class="filter-panel"><div class="search-field">${icon('search')}<input type="search" id="provider-search" list="provider-search-suggestions" aria-label="Search providers by name or specialty" placeholder="Search by specialty or provider name…" value="${escape(filters.query)}"></div>${(() => { const opts = searchSuggestions.length ? searchSuggestions : ["Rheumatology","Endocrinology","Gastroenterology","Neurology","Dermatology","Immunology","Primary care"]; return `<datalist id="provider-search-suggestions">${opts.map(o => `<option value="${o.replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}"></option>`).join('')}</datalist>`; })()} <div class="filter-row"><label>Diagnosis<select data-filter="diagnosis">${diagnosisOptions.join('')}</select></label><label>Distance<select data-filter="distance"><option value="any" ${filters.distance === 'any' ? 'selected' : ''}>Any radius</option><option value="5" ${filters.distance === '5' ? 'selected' : ''}>Within 5 miles</option><option value="10" ${filters.distance === '10' ? 'selected' : ''}>Within 10 miles</option><option value="25" ${filters.distance === '25' ? 'selected' : ''}>Within 25 miles</option></select></label><label>Rating<select data-filter="rating"><option value="any" ${filters.rating === 'any' ? 'selected' : ''}>Any rating</option><option value="3" ${filters.rating === '3' ? 'selected' : ''}>3 stars and up</option><option value="4" ${filters.rating === '4' ? 'selected' : ''}>4 stars and up</option><option value="4.5" ${filters.rating === '4.5' ? 'selected' : ''}>4.5 stars and up</option></select></label></div></div>`;
}
function directory() {
  const saved = view === 'saved';
  if (!session.profile) {
    return `${pageHeading('', 'Find Care', 'Set your diagnosis, insurance, and location to find care options near you.', '')}<div class="no-profile-prompt">${icon('search')}<p>ally needs a few details to find care options for you.</p><button class="primary" data-action="profile">Set my preferences ${icon('arrow')}</button></div>`;
  }
  return `${pageHeading('', saved ? 'Saved providers' : 'Find Care', saved ? '' : `Care options in ${locations[session.profile.location].label}.`, `<button class="secondary" data-action="profile">Edit preferences</button>`)}${saved ? '' : filterControls()}<div id="provider-results">${providerResults()}</div>`;
}
function savedSuggestionsPage() {
  const saved = session.savedSuggestions || [];
  const conds = session.profile ? (Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean)).filter(Boolean) : [];
  const activeTab = savedQuestionsTab;
  const multiDiag = conds.length > 1;

  // Tab bar — only show when user has multiple diagnoses and there are saved questions
  const tabBar = (multiDiag && saved.length) ? `<div class="resource-tabs" role="tablist">${['all', ...conds].map(t => `<button role="tab" class="resource-tab${activeTab === t ? ' active' : ''}" data-sq-tab="${escape(t)}" aria-selected="${activeTab === t}">${t === 'all' ? 'All diagnoses' : escape(t)}</button>`).join('')}</div>` : '';

  let cards = '';
  if (!saved.length) {
    cards = `<div class="empty">${icon('leaf')}<h2>No saved questions yet.</h2><button class="secondary" style="margin-top:16px" data-action="go-generate-questions">Generate questions</button></div>`;
  } else if (!multiDiag || activeTab !== 'all') {
    // Single diagnosis or filtered tab — flat list
    const visible = activeTab === 'all' ? saved : saved.filter(s => s.diagnosis === activeTab);
    cards = visible.length
      ? `<div class="saved-suggestion-grid">${visible.map(s => savedQuestionCard(s)).join('')}</div>`
      : `<div class="empty">${icon('leaf')}<p>No questions saved for this diagnosis yet.</p></div>`;
  } else {
    // All tab with multiple diagnoses — group by diagnosis
    const groups = {};
    saved.forEach(s => {
      const key = s.diagnosis || 'General';
      if (!groups[key]) groups[key] = [];
      groups[key].push(s);
    });
    // Show known conditions first, then anything else
    const orderedKeys = [...conds.filter(c => groups[c]), ...Object.keys(groups).filter(k => !conds.includes(k))];
    cards = orderedKeys.map(key => `<div class="sq-group"><span class="eyebrow sq-group-label">${escape(key)}</span><div class="saved-suggestion-grid">${groups[key].map(s => savedQuestionCard(s)).join('')}</div></div>`).join('');
  }

  return `${pageHeading('', 'Saved questions', '')}${tabBar}${cards}`;
}
function savedQuestionCard(s) {
  return `<article class="care-gap-card"><div><span class="gap-label">${escape(s.diagnosis || 'Your care')}</span><strong>${escape(s.title)}</strong><p>${escape(s.detail)}</p><blockquote>${escape(s.question)}</blockquote></div><button class="text-button" data-unsave-suggestion="${escape(s.id)}">${icon('close')} Remove</button></article>`;
}
function allConditions() {
  if (!session.profile) return [];
  return (Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean));
}
function mergedAIState() {
  // Combine cached results from every condition into one list, tagging each provider with its condition
  const conds = allConditions();
  const states = conds.map(c => ({ cond: c, s: aiCache[c] || { results: null, loading: false, error: null } }));
  const anyLoading = states.some(({ s }) => s.loading);
  const anyResults = states.some(({ s }) => s.results);
  const errors = states.filter(({ s }) => s.error && !s.results).map(({ s }) => s.error);
  const providers = [];
  const seen = new Set();
  states.forEach(({ cond, s }) => {
    if (!s.results?.providers) return;
    s.results.providers.forEach(p => {
      const key = p.npi || p.name;
      if (!seen.has(key)) { seen.add(key); providers.push({ ...p, _condition: cond }); }
    });
  });
  return { anyLoading, anyResults, providers, errors, allDone: !anyLoading };
}
function providerResults() {
  if (view === 'saved') {
    const staticList = findProviders({ ...session.profile, condition: focusedCondition() }, {}, session.saved);
    const staticIds = new Set(staticList.map(p => p.id));
    const aiSaved = session.saved
      .filter(id => !staticIds.has(id) && agentProviderCache[id])
      .map(id => agentProviderCache[id]);
    const list = [...staticList, ...aiSaved];
    return `<div class="results-toolbar"><p role="status"><strong>${list.length}</strong> saved provider${list.length === 1 ? '' : 's'}</p></div>${list.length ? `<div class="provider-grid">${list.map(p => agentProviderCache[p.id] ? agentProviderCard(p) : providerCard(p)).join('')}</div>` : `<div class="empty">${icon('bookmark')}<h2>Your shortlist starts here.</h2><button class="secondary" data-action="find" style="margin-top:16px">Find care</button></div>`}`;
  }
  if (!session.profile) return '';
  const merged = mergedAIState();
  if (merged.anyLoading && !merged.anyResults) {
    return '<div class="ai-loading" role="status" aria-live="polite"><div class="loading-pulse"></div><p id="provider-loading-msg">' + LOADING_MSGS[0] + '</p></div>';
  }
  if (merged.anyResults) {
    let list = merged.providers;
    // Diagnosis filter — client-side only, no re-fetch
    if (filters.diagnosis !== 'all') list = list.filter(p => p._condition === filters.diagnosis);
    if (filters.query) list = list.filter(p => `${p.name} ${p.specialty || ''}`.toLowerCase().includes(filters.query.toLowerCase()));
    if (filters.inNetwork) list = list.filter(p => p.insurance?.status === 'in_network');
    if (filters.distance !== 'any') list = list.filter(p => (p.distanceMiles || 0) <= Number(filters.distance));
    if (filters.rating !== 'any') list = list.filter(p => (p.rating || 0) >= Number(filters.rating));
    const loc = escape(locations[session.profile.location]?.label || session.profile.location);
    const stillLoading = merged.anyLoading ? `<p class="small muted" style="margin-top:8px">Still searching for more diagnoses…</p>` : '';
    return `<div class="results-toolbar"><p role="status"><strong>${list.length}</strong> provider${list.length === 1 ? '' : 's'} found <span>· ${loc}</span></p></div>${stillLoading}${list.length ? `<div class="provider-grid">${list.map(p => agentProviderCard(p)).join('')}</div>` : `<div class="empty">${icon('search')}<h2>No providers found.</h2><p>Try adjusting your filters.</p></div>`}<p class="small muted" style="margin-top:1.5rem;text-align:center">Providers sourced from NPI Registry · Always call to confirm insurance, availability, and details before booking.</p>`;
  }
  if (merged.errors.length) {
    return `<div class="find-care-trigger"><p class="find-care-ready">Something went wrong finding providers. <button class="text-button" data-action="run-find-care">Try again</button></p></div>`;
  }
  return `<div class="find-care-trigger"><button class="primary" data-action="run-find-care">${icon('search')} Find care options</button></div>`;
}
async function fetchResources() {
  if (!session.profile) return;
  if (resourcesCache.loading || resourcesCache.results) return;
  resourcesCache = { results: null, loading: true, error: null };
  if (view === 'resources') render();
  try {
    const conds = Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean);
    const result = await fetchConditionResources({ conditions: conds });
    resourcesCache = { results: result, loading: false, error: null };
  } catch (err) {
    resourcesCache = { results: null, loading: false, error: err.message };
    console.error('Resources agent:', err);
  }
  if (view === 'resources') render();
}
function resourceCard(r) { return `<a class="resource-card" href="${r.url}" target="_blank" rel="noopener noreferrer"><span class="resource-icon">${icon('book')}</span><div><span class="eyebrow">${r.source}</span><h3>${r.title}</h3><p>${r.text}</p><small>Read at the source · opens a new tab</small></div>${icon('external')}</a>`; }
function resourcePage() {
  const conds = session.profile ? (Array.isArray(session.profile.conditions) ? session.profile.conditions : [session.profile.condition].filter(Boolean)).filter(c => c !== 'Not sure') : [];
  const rs = resourcesCache;

  if (rs.loading) {
    return `${pageHeading('', 'Understanding, at your own pace.', '')}<div class="resource-notice">${icon('book')}<p>Peer-reviewed research matched to your diagnosis. These support a conversation with your care team — they do not replace medical advice.</p></div><div class="ai-loading" role="status" aria-live="polite"><div class="loading-pulse"></div><p>ally AI is finding research for your diagnoses…</p></div>`;
  }

  if (rs.error) {
    return `${pageHeading('', 'Understanding, at your own pace.', '')}<div class="resource-notice">${icon('book')}<p>Peer-reviewed research matched to your diagnosis. These support a conversation with your care team — they do not replace medical advice.</p></div><div class="ask-error"><p>Couldn't load research right now. <button class="text-button" data-action="run-fetch-resources">Try again</button></p></div>`;
  }

  if (!rs.results) {
    return `${pageHeading('', 'Understanding, at your own pace.', '')}<div class="resource-notice">${icon('book')}<p>Peer-reviewed research matched to your diagnosis. These support a conversation with your care team — they do not replace medical advice.</p></div><div class="dash-empty">${icon('book')}<p>Set your preferences to see research matched to your diagnoses.</p><button class="primary" data-action="profile">Set my preferences ${icon('arrow')}</button></div>`;
  }

  const allResources = rs.results.resources || [];
  const interactions = rs.results.interactions || [];
  const tabs = conds.length > 1 ? ['all', ...conds] : conds;
  const activeTab = resourcesTab;
  const tabBar = tabs.length > 1 ? `<div class="resource-tabs" role="tablist">${tabs.map(t => `<button role="tab" class="resource-tab${activeTab === t ? ' active' : ''}" data-resource-tab="${escape(t)}" aria-selected="${activeTab === t}">${t === 'all' ? 'All diagnoses' : escape(t)}</button>`).join('')}</div>` : '';

  let cards = '';
  if (activeTab === 'all' && interactions.length) {
    const interactionCards = interactions.map(r => `<a class="resource-card resource-card--interaction" href="${r.url}" target="_blank" rel="noopener noreferrer"><span class="resource-icon">${icon('activity')}</span><div><span class="eyebrow">${escape(r.type || 'Comorbidity research')} · ${escape((r.conditions || []).join(' & '))}</span><h3>${escape(r.title)}</h3><p>${escape(r.summary)}</p><small>Opens in a new tab</small></div>${icon('external')}</a>`).join('');
    const condCards = allResources.map(r => aiResourceCard(r)).join('');
    cards = `<div class="resource-interaction-section"><span class="eyebrow">HOW YOUR DIAGNOSES RELATE</span><div class="resource-grid">${interactionCards}</div></div><div class="resource-all-section"><span class="eyebrow">BY DIAGNOSIS</span><div class="resource-grid">${condCards}</div></div>`;
  } else {
    const filtered = activeTab === 'all' ? allResources : allResources.filter(r => r.condition === activeTab);
    cards = filtered.length ? `<div class="resource-grid">${filtered.map(r => aiResourceCard(r)).join('')}</div>` : `<p class="empty">No research found for this diagnosis.</p>`;
  }

  return `${pageHeading('', 'Understanding, at your own pace.', '')}<div class="resource-notice">${icon('book')}<p>Peer-reviewed research matched to your diagnosis. These support a conversation with your care team — they do not replace medical advice.</p></div>${tabBar}<div id="resource-results">${cards}</div>`;
}
function aiResourceCard(r) {
  return `<a class="resource-card" href="${r.url}" target="_blank" rel="noopener noreferrer"><span class="resource-icon">${icon('book')}</span><div><span class="eyebrow">${escape(r.source)}${r.type ? ' · ' + escape(r.type) : ''}</span><h3>${escape(r.title)}</h3><p>${escape(r.summary)}</p><small>Opens in a new tab</small></div>${icon('external')}</a>`;
}
function resourceResults() {
  const list = resources.filter(r => resourceTopic === 'all' || !r.condition || r.condition === focusedCondition()).filter(r => `${r.title} ${r.text} ${r.source}`.toLowerCase().includes(resourceQuery.toLowerCase()));
  return list.length ? list.map(resourceCard).join('') : '<p class="empty">No resources match. Try another search or choose All topics.</p>';
}
function compareBar() { return `<div class="compare-bar" aria-label="Provider comparison"><strong>${comparison.length} of 3 selected</strong><span>See your options side by side.</span><button class="primary" data-action="compare" ${comparison.length < 2 ? 'disabled' : ''}>Compare providers ${icon('arrow')}</button><button class="text-button" data-action="clear-compare">Clear</button></div>`; }
function showComparison() {
  const list = comparison.map(id => providers.find(p => p.id === id));
  showDialog(`<span class="eyebrow">YOUR OPTIONS, SIDE BY SIDE</span><h2>A clearer comparison.</h2><p>Every value below is fictional sample data. Verify your exact plan and current availability with a real provider before booking.</p><div class="table-scroll"><table><caption class="sr-only">Comparison of selected fictional providers</caption><thead><tr><th scope="col">Compare</th>${list.map(p => `<th scope="col">Dr. ${p.name}</th>`).join('')}</tr></thead><tbody>${[['Specialty', p => p.specialty], ['Plan compatibility', p => networkLabel(p, session.profile)], ['Sample plans', p => p.plans.join(', ')], ['Sample distance', p => `${distance(p, session.profile)} miles`], ['Sample opening', p => `In ${p.days} days`], ['Next step', p => `<button class="text-button" data-provider="${p.id}">View sample profile</button>`]].map(([label, fn]) => `<tr><th scope="row">${label}</th>${list.map(p => `<td>${fn(p)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
}
function showProvider(id) {
  const p = providers.find(p => p.id === id);
  showDialog(`<span class="sample-tag">FICTIONAL SAMPLE PROVIDER</span><div class="detail-heading"><span class="avatar ${p.color}">${p.initials}</span><div><h2>Dr. ${p.name}</h2><p>${p.specialty} · ${locations[session.profile.location].label}</p></div></div><dl class="detail-facts"><div><dt>Rating</dt><dd>${p.rating}★ <small>${p.reviews.length} fictional reviews · Clinic size: ${p.clinicSize} providers</small></dd></div><div><dt>Insurance</dt><dd>${networkLabel(p, session.profile)}<small>Example plans: ${p.plans.join(', ')}.</small></dd></div><div><dt>Distance</dt><dd>${distance(p, session.profile)} miles</dd></div><div><dt>Availability</dt><dd>In ${p.days} days</dd></div></dl><div class="provider-review"><strong>Helpful reviews</strong>${p.reviews.slice(0,2).map(r => `<p>“${escape(r.text)}” <small>${r.helpful} found helpful</small></p>`).join('')}<small>AI summary: Review themes emphasize clear communication and time for questions.</small></div><div class="detail-actions"><button class="primary" data-book="${p.id}">Try demo booking ${icon('arrow')}</button><button class="secondary" data-phone="${p.id}">Call to book</button><button class="text-button" data-save="${p.id}">${session.saved.includes(p.id) ? 'Unsave provider' : 'Save provider'}</button></div>`);
}
function showBooking(id) {
  const p = providers.find(p => p.id === id);
  const dates = [p.days, p.days + 1, p.days + 3].map(offset => { const date = new Date(); date.setDate(date.getDate() + offset); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; });
  showDialog(`<span class="sample-tag">DEMO BOOKING · NO REAL APPOINTMENT</span><h2>Try taking the next step.</h2><p>Choose an illustrative time with fictional Dr. ${p.name}. Nothing is sent to a provider.</p><form id="booking-form" data-id="${p.id}"><label>Sample date<select name="date">${dates.map(date => `<option value="${date}">${new Date(`${date}T12:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</option>`).join('')}</select></label><label>Sample time (selected area’s local time)<select name="time"><option>9:00 AM</option><option>11:30 AM</option><option>2:00 PM</option></select></label><button type="submit" class="primary full">Add demo appointment ${icon('arrow')}</button></form><p class="small muted">For real care, contact your insurer and provider to verify network status, referrals, costs, and scheduling.</p>`);
}
function appointments() {
  return session.appointments.length ? `<section class="appointment-panel"><span class="eyebrow">PRACTICE YOUR NEXT STEP</span><h3>Demo appointments</h3><p class="small muted">Not real bookings. Nothing was sent.</p>${session.appointments.map((a, i) => `<div class="appointment"><strong>Dr. ${providers.find(p => p.id === a.id).name}</strong><span>${escape(a.date)} · ${escape(a.time)}</span><button class="text-button" data-cancel="${i}">Remove demo appointment</button></div>`).join('')}</section>` : '';
}
function about() { showDialog(`<span class="eyebrow">ABOUT THIS PROTOTYPE</span><h2>Support, with clear boundaries.</h2><p>ally is an initial healthcare navigation prototype for women with new autoimmune diagnoses, based on the ally product pitch.</p><ul class="about-list"><li><strong>Fictional care directory.</strong> Names, plans, distances, phone numbers, and appointment openings are sample data. They are not verified.</li><li><strong>A scripted advocate.</strong> ally uses simple matching rules. There is no live AI, diagnosis, or treatment advice.</li><li><strong>Session-only preferences.</strong> Your selections, saves, checklist, and demo appointments stay in this browser session. No analytics or account.</li><li><strong>Real educational links.</strong> Resources open NIH websites. Those sites have their own privacy policies.</li><li><strong>Research status.</strong> No prior user study was provided. Design choices are hypotheses from the product brief, not validated findings.</li></ul><button class="secondary" data-action="clear-session">Clear session & return to welcome</button>`); }
function showWalkthrough() {
  showDialog(`<span class="eyebrow">GUIDED DEMO</span><h2>A quick walk through ally.</h2><ol class="walkthrough-list"><li><strong>Set up your care</strong><p>Choose diagnoses, insurance, and a sample area.</p><button class="text-button" data-action="walkthrough-start" data-step="onboard">Start setup ${icon('arrow')}</button></li><li><strong>Find care</strong><p>Search by name or specialty, then filter by distance, rating, or clinic size.</p></li><li><strong>Compare and save</strong><p>See star ratings, helpful reviews, and save providers.</p></li><li><strong>Prepare questions</strong><p>Turn symptom and treatment gaps into saved questions.</p></li><li><strong>Explore resources</strong><p>Open condition-specific educational information.</p></li></ol>`);
}

// --- Agent 3 — Ask Your Doctor About ---
function renderAskGroups(results) {
  const gaps = results.gaps || [];

  function questionHTML(q, gapIdx, qIdx) {
    const id = `gap-${gapIdx}-q-${qIdx}`;
    const saved = (session.savedSuggestions || []).some(item => item.id === id);
    return `<div class="ask-item"><p class="ask-question">${escape(q)}</p><button class="icon-button ask-save ${saved ? 'is-saved' : ''}" data-save-ask-suggestion="${escape(id)}" data-save-question="${escape(q)}" data-save-context="" data-save-category="" aria-label="${saved ? 'Unsave' : 'Save'} question" aria-pressed="${saved}">${icon(saved ? 'check' : 'bookmark')}</button></div>`;
  }

  if (!gaps.length) {
    return `<div class="ask-results"><p class="muted" style="padding:12px 0">No care gaps identified — log some symptoms and treatments first.</p><button class="text-button refresh-btn" data-action="run-ask-doctor">${icon('activity')} Refresh</button></div>`;
  }

  const chevron = `<svg class="gap-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4,6 8,10 12,6"/></svg>`;
  const cardsHTML = gaps.map((g, gapIdx) => {
    const qs = Array.isArray(g.questions) ? g.questions : [];
    const condBadge = g.condition ? `<span class="gap-condition-badge">${escape(g.condition)}</span>` : '';
    const header = `<div class="gap-label-row">${condBadge}<strong>${escape(g.title || 'Care gap')}</strong></div>`;
    const whyHTML = g.why ? `<p class="gap-why">${escape(g.why)}</p>` : '';
    const questionsHTML = qs.map((q, qi) => questionHTML(q, gapIdx, qi)).join('');
    return `<details class="gap-card"><summary class="gap-card-summary">${header}<span class="gap-count">${qs.length} question${qs.length !== 1 ? 's' : ''}</span>${chevron}</summary><div class="gap-card-questions">${whyHTML}${questionsHTML || '<p class="small muted" style="padding:8px 0">No questions generated for this gap.</p>'}</div></details>`;
  }).join('');

  return `<div class="ask-results"><div class="ask-gaps">${cardsHTML}</div><button class="text-button refresh-btn" data-action="run-ask-doctor">${icon('activity')} Refresh</button></div>`;
}

async function runAskDoctor() {
  try {
    const result = await askDoctor({ symptoms: session.symptoms || [], treatments: session.treatments || [], profile: session.profile });
    askDoctorResults = result;
    askDoctorState = 'done';
  } catch (err) {
    console.error('Agent 3:', err);
    askDoctorError = err.message;
    askDoctorState = 'error';
  }
  render();
}

// --- Phase 2 dashboard dialog functions ---
function showAddProviderDialog(editId = null) {
  const existing = editId ? (session.myProviders || []).find(p => p.id === editId) : null;
  const chips = ['Endocrinologist','Primary Care','Rheumatologist','Integrative Medicine','Nutritionist / Dietitian','Cardiologist','Gynecologist','Neurologist'];
  showDialog(`<span class="eyebrow">${existing ? 'EDIT' : 'ADD'} PROVIDER</span>
    <h2>${existing ? 'Update provider' : 'Who\'s on your care team?'}</h2>
    <div class="quick-chips">${chips.map(c => `<button class="chip" type="button" data-chip-target="provider-specialty" data-chip-value="${escape(c)}">${escape(c)}</button>`).join('')}</div>
    <form id="add-provider-form" data-edit-id="${editId || ''}">
      <label class="form-label">Provider name <span class="optional-label">(optional)</span><input type="text" name="name" placeholder="Full name" value="${existing ? escape(existing.name) : ''}" autocomplete="off"></label>
      <label class="form-label">Office or clinic name <span class="optional-label">(optional)</span><input type="text" name="office" placeholder="Office or clinic name" value="${existing ? escape(existing.office || '') : ''}" autocomplete="off"></label>
      <label class="form-label">Specialty<input type="text" name="specialty" id="provider-specialty" placeholder="Specialty" value="${existing ? escape(existing.specialty) : ''}" autocomplete="off"></label>
      <fieldset class="radio-group"><legend>Status</legend>
        <label class="radio-label"><input type="radio" name="isCurrent" value="true" ${!existing || existing.isCurrent ? 'checked' : ''}> Current provider</label>
        <label class="radio-label"><input type="radio" name="isCurrent" value="false" ${existing && !existing.isCurrent ? 'checked' : ''}> Past provider</label>
      </fieldset>
      <label class="check-label"><input type="checkbox" name="inNetwork" ${existing && existing.inNetwork ? 'checked' : ''}> In my network</label>
      ${editId ? `<button class="text-button remove-link" type="button" data-remove-provider="${editId}">Remove provider</button>` : ''}
      <button class="primary full" type="submit">${existing ? 'Save changes' : 'Add to my care team'}</button>
    </form>`);
}
function showAddSymptomDialog(editId = null) {
  const existing = editId ? (session.symptoms || []).find(s => s.id === editId) : null;
  const chips = ['Fatigue','Brain fog','Weight gain','Cold intolerance','Hair thinning','Dry skin','Joint pain','Muscle weakness','Depression / anxiety','Constipation','Memory issues','Palpitations'];
  if (existing) {
    // Edit mode: single symptom form
    showDialog(`<span class="eyebrow">EDIT SYMPTOM</span>
      <h2>Update symptom</h2>
      <form id="add-symptom-form" data-edit-id="${editId}">
        <label class="form-label">Symptom<input type="text" name="name" id="symptom-name" required placeholder="Symptom name" value="${escape(existing.name)}" autocomplete="off"></label>
        <fieldset class="severity-fieldset"><legend>How significant is this?</legend>
          <div class="severity-options">
            ${[{v:1,label:'Mild'},{v:2,label:'Moderate'},{v:3,label:'Significant'}].map(opt => `<label class="sev-opt"><input type="radio" name="severity" value="${opt.v}" ${existing.severity===opt.v?'checked':''}><span class="sev-dots">${[1,2,3].map(n=>`<span class="severity-dot${n<=opt.v?' filled':''}"></span>`).join('')}</span><span>${opt.label}</span></label>`).join('')}
          </div>
        </fieldset>
        <button class="text-button remove-link" type="button" data-remove-symptom="${editId}">Remove symptom</button>
        <button class="primary full" type="submit">Save changes</button>
      </form>`);
  } else {
    // Add mode: multi-symptom with chip-based selection
    showDialog(`<h2>What are you experiencing?</h2>
      <p class="form-hint">Select all that apply, or type your own below.</p>
      <form id="add-symptom-form" data-edit-id="">
        <div class="symptom-chip-grid" id="symptom-chip-grid">${chips.map(c => `<button class="chip symptom-toggle-chip" type="button" data-sym-name="${escape(c)}">${escape(c)}</button>`).join('')}</div>
        <div class="symptom-custom-row">
          <input type="text" id="symptom-custom-input" placeholder="Other symptom…" autocomplete="off">
          <button class="secondary" type="button" id="symptom-add-custom">Add</button>
        </div>
        <div id="symptom-staged-list" class="symptom-staged-list"></div>
        <input type="hidden" name="symptomData" id="symptom-data-field" value="[]">
        <button class="primary full" type="submit" id="symptom-submit-btn" disabled>Add symptoms</button>
      </form>`);
    // Wire up multi-symptom JS after dialog renders
    requestAnimationFrame(() => {
      const staged = new Map(); // name → severity
      const dataField = document.getElementById('symptom-data-field');
      const stagedList = document.getElementById('symptom-staged-list');
      const submitBtn = document.getElementById('symptom-submit-btn');

      function sevLabel(v) { return v === 3 ? 'Significant' : v === 2 ? 'Moderate' : 'Mild'; }
      function sevClass(v) { return v === 3 ? 'sev-high' : v === 2 ? 'sev-mid' : 'sev-low'; }

      function syncData() {
        dataField.value = JSON.stringify([...staged.entries()].map(([name, sev]) => ({ name, severity: sev })));
      }

      function renderStaged() {
        syncData();
        submitBtn.disabled = staged.size === 0;
        submitBtn.textContent = staged.size > 1 ? `Add ${staged.size} symptoms` : staged.size === 1 ? 'Add symptom' : 'Add symptoms';
        stagedList.innerHTML = [...staged.entries()].map(([name, sev]) => `
          <div class="symptom-staged-item" data-staged-name="${escape(name)}">
            <span class="staged-name">${escape(name)}</span>
            <div class="staged-sev-picker">
              ${[1,2,3].map(v => `<button class="staged-sev-btn${sev===v?' active':''}" type="button" data-sev-name="${escape(name)}" data-sev-val="${v}">${sevLabel(v)}</button>`).join('')}
            </div>
            <button class="icon-button" type="button" data-unstage="${escape(name)}" aria-label="Remove ${escape(name)}">${icon('close')}</button>
          </div>`).join('');
      }

      function toggleChip(name) {
        if (staged.has(name)) {
          staged.delete(name);
          document.querySelector(`.symptom-toggle-chip[data-sym-name="${CSS.escape(name)}"]`)?.classList.remove('active');
        } else {
          staged.set(name, 1);
          document.querySelector(`.symptom-toggle-chip[data-sym-name="${CSS.escape(name)}"]`)?.classList.add('active');
        }
        renderStaged();
      }

      document.querySelectorAll('.symptom-toggle-chip').forEach(btn => btn.addEventListener('click', () => toggleChip(btn.dataset.symName)));

      document.getElementById('symptom-add-custom').addEventListener('click', () => {
        const inp = document.getElementById('symptom-custom-input');
        const val = inp.value.trim();
        if (val && !staged.has(val)) { staged.set(val, 1); inp.value = ''; renderStaged(); }
      });
      document.getElementById('symptom-custom-input').addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('symptom-add-custom').click(); }
      });

      stagedList.addEventListener('click', e => {
        const sevBtn = e.target.closest('[data-sev-name]');
        if (sevBtn) { staged.set(sevBtn.dataset.sevName, Number(sevBtn.dataset.sevVal)); renderStaged(); return; }
        const removeBtn = e.target.closest('[data-unstage]');
        if (removeBtn) {
          staged.delete(removeBtn.dataset.unstage);
          document.querySelector(`.symptom-toggle-chip[data-sym-name="${CSS.escape(removeBtn.dataset.unstage)}"]`)?.classList.remove('active');
          renderStaged();
        }
      });
    });
  }
}
function showAddTreatmentDialog(editId = null) {
  const existing = editId ? (session.treatments || []).find(t => t.id === editId) : null;
  const chips = ['Levothyroxine','Liothyronine (T3)','Selenium supplement','Vitamin D','Gluten-free diet','Low-carb diet','Stress management','Acupuncture'];
  const types = ['Medication','Supplement','Lifestyle','Other'];
  const statuses = [{v:'working',label:'Working well'},{v:'partial',label:'Somewhat'},{v:'not-working',label:'Not working'},{v:'unknown',label:'Too early to tell'}];

  if (existing) {
    // Edit mode: single treatment form
    showDialog(`<span class="eyebrow">EDIT TREATMENT</span>
      <h2>Update treatment</h2>
      <form id="add-treatment-form" data-edit-id="${editId}">
        <label class="form-label">Treatment name<input type="text" name="name" id="treatment-name" required placeholder="Medication, supplement, or lifestyle change" value="${escape(existing.name)}" autocomplete="off"></label>
        <label class="form-label">Type<select name="type">${types.map(t=>`<option value="${t}" ${existing.type===t?'selected':''}>${t==='Lifestyle'?'Lifestyle change':t}</option>`).join('')}</select></label>
        <fieldset class="radio-group status-group"><legend>Is this working for you?</legend>
          ${statuses.map(o=>`<label class="radio-label"><input type="radio" name="status" value="${o.v}" ${existing.status===o.v?'checked':''}> ${o.label}</label>`).join('')}
        </fieldset>
        <label class="check-label"><input type="checkbox" name="sideEffects" id="side-effects-check" ${existing.sideEffects?'checked':''}> I'm experiencing side effects</label>
        <div class="side-effects-detail" id="side-effects-detail" style="${existing.sideEffects?'':'display:none'}">
          <label class="form-label" style="margin-top:4px">Which side effects?<input type="text" name="sideEffectsDetail" placeholder="e.g. nausea, fatigue, headaches" value="${existing.sideEffectsDetail ? escape(existing.sideEffectsDetail) : ''}"></label>
        </div>
        <button class="text-button remove-link" type="button" data-remove-treatment="${editId}">Remove treatment</button>
        <button class="primary full" type="submit">Save changes</button>
      </form>`);
    requestAnimationFrame(() => {
      const cb = document.getElementById('side-effects-check');
      const detail = document.getElementById('side-effects-detail');
      if (cb && detail) cb.addEventListener('change', () => { detail.style.display = cb.checked ? '' : 'none'; });
    });
  } else {
    // Add mode: multi-treatment staging
    showDialog(`<h2>What are you currently trying?</h2>
      <p class="form-hint">Select all that apply, or type your own below.</p>
      <form id="add-treatment-form" data-edit-id="">
        <div class="symptom-chip-grid" id="treatment-chip-grid">${chips.map(c => `<button class="chip symptom-toggle-chip" type="button" data-treat-name="${escape(c)}">${escape(c)}</button>`).join('')}</div>
        <div class="symptom-custom-row">
          <input type="text" id="treatment-custom-input" placeholder="Other treatment…" autocomplete="off">
          <button class="secondary" type="button" id="treatment-add-custom">Add</button>
        </div>
        <div id="treatment-staged-list" class="symptom-staged-list"></div>
        <input type="hidden" name="treatmentData" id="treatment-data-field" value="[]">
        <button class="primary full" type="submit" id="treatment-submit-btn" disabled>Add treatments</button>
      </form>`);

    requestAnimationFrame(() => {
      const staged = new Map(); // name -> { type, status }
      const dataField = document.getElementById('treatment-data-field');
      const stagedList = document.getElementById('treatment-staged-list');
      const submitBtn = document.getElementById('treatment-submit-btn');

      function statusLabel(v) { return v === 'working' ? 'Working' : v === 'partial' ? 'Somewhat' : v === 'not-working' ? 'Not working' : 'Too early to tell'; }

      function syncData() {
        dataField.value = JSON.stringify([...staged.entries()].map(([name, d]) => ({ name, type: d.type, status: d.status, sideEffects: d.sideEffects || false, sideEffectsDetail: d.sideEffectsDetail || '' })));
      }

      function renderStaged() {
        syncData();
        submitBtn.disabled = staged.size === 0;
        submitBtn.textContent = staged.size > 1 ? `Add ${staged.size} treatments` : staged.size === 1 ? 'Add treatment' : 'Add treatments';
        stagedList.innerHTML = [...staged.entries()].map(([name, d]) => `
          <div class="symptom-staged-item treat-staged-item" data-staged-name="${escape(name)}">
            <div class="treat-staged-header">
              <span class="staged-name">${escape(name)}</span>
              <button class="icon-button" type="button" data-untreat="${escape(name)}" aria-label="Remove ${escape(name)}">${icon('close')}</button>
            </div>
            <div class="treat-staged-dropdowns">
              <label class="treat-sel-label">Type
                <select class="treat-type-sel" data-treat-name="${escape(name)}">
                  ${types.map(t => `<option value="${t}"${d.type===t?' selected':''}>${t==='Lifestyle'?'Lifestyle change':t}</option>`).join('')}
                </select>
              </label>
              <label class="treat-sel-label">Impact
                <select class="treat-status-sel" data-status-sel-name="${escape(name)}">
                  ${[['working','Working'],['partial','Somewhat'],['not-working','Not working'],['unknown','Too early to tell']].map(([v,l]) => `<option value="${v}"${d.status===v?' selected':''}>${l}</option>`).join('')}
                </select>
              </label>
              <label class="treat-side-effects-toggle treat-se-inline"><input type="checkbox" data-se-name="${escape(name)}" ${d.sideEffects?'checked':''}> Side effects</label>
            </div>
            ${d.sideEffects ? `<input class="treat-se-detail" type="text" placeholder="Describe side effects (e.g. nausea, fatigue)" data-se-detail="${escape(name)}" value="${escape(d.sideEffectsDetail||'')}" autocomplete="off">` : ''}
          </div>`).join('');
      }

      function toggleChip(name) {
        if (staged.has(name)) {
          staged.delete(name);
          document.querySelector(`.symptom-toggle-chip[data-treat-name="${CSS.escape(name)}"]`)?.classList.remove('active');
        } else {
          staged.set(name, { type: 'Medication', status: 'unknown', sideEffects: false, sideEffectsDetail: '' });
          document.querySelector(`.symptom-toggle-chip[data-treat-name="${CSS.escape(name)}"]`)?.classList.add('active');
        }
        renderStaged();
      }

      document.getElementById('treatment-chip-grid').addEventListener('click', e => {
        const chip = e.target.closest('[data-treat-name]');
        if (chip) toggleChip(chip.dataset.treatName);
      });

      document.getElementById('treatment-add-custom').addEventListener('click', () => {
        const inp = document.getElementById('treatment-custom-input');
        const name = inp.value.trim();
        if (name && !staged.has(name)) { staged.set(name, { type: 'Medication', status: 'unknown', sideEffects: false, sideEffectsDetail: '' }); renderStaged(); }
        inp.value = '';
      });

      document.getElementById('treatment-custom-input').addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('treatment-add-custom').click(); }
      });

      stagedList.addEventListener('change', e => {
        const sel = e.target.closest('.treat-type-sel');
        if (sel && staged.has(sel.dataset.treatName)) {
          staged.get(sel.dataset.treatName).type = sel.value;
          syncData();
          return;
        }
        const statusSel = e.target.closest('.treat-status-sel');
        if (statusSel && staged.has(statusSel.dataset.statusSelName)) {
          staged.get(statusSel.dataset.statusSelName).status = statusSel.value;
          syncData();
          return;
        }
        const seCb = e.target.closest('[data-se-name]');
        if (seCb && staged.has(seCb.dataset.seName)) {
          staged.get(seCb.dataset.seName).sideEffects = seCb.checked;
          if (!seCb.checked) staged.get(seCb.dataset.seName).sideEffectsDetail = '';
          renderStaged();
          return;
        }
        const seDetail = e.target.closest('[data-se-detail]');
        if (seDetail && staged.has(seDetail.dataset.seDetail)) {
          staged.get(seDetail.dataset.seDetail).sideEffectsDetail = seDetail.value;
          syncData();
        }
      });

      stagedList.addEventListener('click', e => {
        const removeBtn = e.target.closest('[data-untreat]');
        if (removeBtn) {
          staged.delete(removeBtn.dataset.untreat);
          document.querySelector(`.symptom-toggle-chip[data-treat-name="${CSS.escape(removeBtn.dataset.untreat)}"]`)?.classList.remove('active');
          renderStaged();
        }
      });
    });
  }
}
async function showFindAidDialog(treatmentName) {
  showDialog(`<span class="eyebrow">COVERAGE OPTIONS</span>
    <h2>Financial aid for ${escape(treatmentName || 'this treatment')}</h2>
    <div class="aid-content"><div class="ai-loading" role="status" aria-live="polite"><div class="loading-pulse"></div><p>ally is searching for coverage options and financial assistance programs…</p></div></div>`);
  try {
    const result = await fetchCoverage({ treatmentName, profile: session.profile });
    if (!dialog.open) return;
    const content = dialog.querySelector('.aid-content');
    if (!content) return;
    content.innerHTML = `
      <p class="aid-summary">${escape(result.summary || '')}</p>
      <div class="aid-options">${(result.options || []).map(o => `
        <div class="aid-option">
          <div class="aid-option-head">
            <strong>${escape(o.name)}</strong>
            <span class="aid-type">${escape(o.type)}</span>
          </div>
          <p class="aid-desc">${escape(o.description)}</p>
          ${o.eligibility ? `<p class="aid-elig"><strong>Eligibility:</strong> ${escape(o.eligibility)}</p>` : ''}
          ${o.note ? `<p class="aid-note">${escape(o.note)}</p>` : ''}
          ${o.url ? `<a class="text-button" href="${escape(o.url)}" target="_blank" rel="noopener">Visit site ${icon('external')}</a>` : ''}
        </div>`).join('')}
      </div>`;
  } catch (err) {
    if (!dialog.open) return;
    const content = dialog.querySelector('.aid-content');
    if (content) content.innerHTML = `<p class="error-state">Could not load coverage options. Please try again later.</p>`;
  }
}

// --- Agent 1 provider rendering ---
function agentProviderCard(p, compact = false) {
  agentProviderCache[p.id] = p;
  const words = p.name.trim().split(/\s+/);
  const initials = (words[0][0] + (words[words.length - 1][0] || '')).toUpperCase();
  const palette = ['teal', 'sage', 'rose', 'warm', 'slate'];
  const colorClass = palette[p.id.split('').reduce((a, c) => (a + c.charCodeAt(0)) & 0xff, 0) % palette.length];
  const saved = session.saved.includes(p.id);
  // City, state from Google address ("Street, City, ST ZIP, Country")
  // Find the "ST NNNNN" part then take the city before it
  const cityState = (() => {
    if (!p.address) return '';
    const parts = p.address.split(',').map(s => s.trim());
    for (let i = parts.length - 1; i >= 1; i--) {
      const m = parts[i].match(/^([A-Z]{2})\s+\d{5}/);
      if (m) return `${parts[i - 1]}, ${m[1]}`;
    }
    return '';
  })();
  // Rating badge: green ≥3.5, yellow <3.5, hidden if no rating
  const ratingBadge = p.rating != null
    ? `<span class="network ${p.rating >= 3.5 ? 'match' : 'verify'}">★ ${p.rating}${p.reviewCount ? ` (${p.reviewCount})` : ''}</span>`
    : '';
  // Clinic name: clickable if website exists
  const nameEl = p.website
    ? `<a href="${escape(p.website)}" target="_blank" rel="noopener noreferrer" class="provider-name-link">${escape(p.name)}</a>`
    : escape(p.name);
  return `<article class="provider-card">
    <div class="provider-top">
      <div class="avatar ${colorClass}">${initials}</div>
      <div class="provider-name">
        <h3>${nameEl}</h3>
        <p>${escape(p.specialty)}</p>
      </div>
      <button class="icon-button save ${saved ? 'is-saved' : ''}" data-save="${escape(p.id)}" aria-label="${saved ? 'Unsave' : 'Save'} ${escape(p.name)}" aria-pressed="${saved}">${icon('bookmark')}</button>
    </div>
    <div class="provider-facts">
      ${ratingBadge}
      <span>${icon('pin')} ~${p.distanceMiles} mi${cityState ? ` · ${cityState}` : ''}</span>
      ${p.hours ? `<span>${icon('clock')} ${escape(p.hours.split(/[,;]/)[0])}</span>` : ''}
    </div>
    ${!compact && p.providers && p.providers.length ? `<p class="why">Providers: ${p.providers.slice(0, 3).map(pr => escape(pr.name)).join(' · ')}</p>` : ''}
    <div class="provider-bottom">
      <span></span>
      <button class="text-button" data-agent-provider="${escape(p.id)}">View details ${icon('arrow')}</button>
    </div>
  </article>`;
}
function showAgentProvider(id) {
  const p = agentProviderCache[id];
  if (!p) return;
  const booking = bookingCache[id];
  let slotsMarkup = '';
  if (booking?.loading) {
    slotsMarkup = '<div class="ai-loading" role="status" aria-live="polite"><div class="loading-pulse"></div><p>Agent 2 is checking publicly listed openings…</p></div>';
  } else if (booking?.error) {
    slotsMarkup = `<div class="why-box"><strong>Could not check availability</strong><p>${escape(booking.error)}</p></div>`;
  } else if (booking?.results) {
    const slots = booking.results.slots;
    slotsMarkup = slots.length
      ? `<div class="why-box"><strong>Publicly listed openings</strong><div class="booking-slots">${slots.map((slot, index) => {
          const date = slot.date ? new Date(`${slot.date}T12:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : 'Date unavailable';
          const mode = slot.mode === 'telehealth' ? 'Telehealth' : 'In person';
          const url = slot.bookingUrl && /^https?:\/\//i.test(slot.bookingUrl) ? slot.bookingUrl : null;
          return `<div class="booking-slot"><div><strong>${escape(date)}</strong><span>${escape(slot.time || 'Time unavailable')} · ${escape(slot.timezone || '')} · ${mode}</span>${slot.note ? `<small>${escape(slot.note)}</small>` : ''}</div>${url ? `<a class="secondary" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Open self-booking ${icon('external')}</a>` : '<span class="small muted">No direct link</span>'}</div>`;
        }).join('')}</div></div>`
      : `<div class="why-box"><strong>No verified openings found</strong><p>Agent 2 could not verify a self-bookable opening. Call the provider before scheduling.</p></div>`;
  }
  showDialog(`
    <div class="detail-heading" style="margin-bottom:1rem">
      <h2 style="margin:0">${escape(p.name)}</h2>
      <p style="margin:.25rem 0 0">${escape(p.specialty)}</p>
    </div>
    ${p.address ? `<p>${escape(p.address)}</p>` : ''}
    <dl class="detail-facts">
      <div><dt>Insurance</dt><dd><small>${escape(p.insurance.note || 'Call to verify coverage')}</small></dd></div>
      <div><dt>Distance</dt><dd>~${p.distanceMiles} miles</dd></div>
      ${p.phone ? `<div><dt>Phone</dt><dd>${escape(p.phone)}</dd></div>` : ''}
      ${p.hours ? `<div><dt>Hours</dt><dd>${escape(p.hours)}</dd></div>` : ''}
      ${p.rating ? `<div><dt>Rating</dt><dd>${p.rating}★${p.reviewCount ? ` ${p.placeId ? `<a href="https://www.google.com/maps/place/?q=place_id:${escape(p.placeId)}" target="_blank" rel="noopener noreferrer">(${p.reviewCount} reviews)</a>` : `(${p.reviewCount} reviews)`}` : ''}</dd></div>` : ''}
    </dl>
    ${p.providers && p.providers.length ? `<div class="why-box"><strong>Providers at this location</strong><ul style="margin:.5rem 0 0;padding-left:1.25rem">${p.providers.map(pr => `<li>${escape(pr.name)} · ${escape(pr.role)}</li>`).join('')}</ul></div>` : ''}
    ${p.reviews?.length ? `<div class="provider-review"><strong>Helpful review</strong><p>“${escape(p.reviews[0].text)}”</p><small>${p.reviews[0].helpful || ''} found helpful</small></div>` : ''}
    <div class="detail-actions">
      <div class="detail-action-row">
        ${p.bookingUrl && /^https?:\/\//.test(p.bookingUrl) ? `<a class="primary" href="${escape(p.bookingUrl)}" target="_blank" rel="noopener noreferrer">Book online ${icon('external')}</a>` : (p.phone ? `<a class="primary" href="tel:${escape(p.phone)}">Call to book ${icon('arrow')}</a>` : '')}
        ${p.phone && p.bookingUrl && /^https?:\/\//.test(p.bookingUrl) ? `<a class="secondary" href="tel:${escape(p.phone)}">Call instead ${icon('arrow')}</a>` : ''}
        ${p.website ? `<a class="secondary" href="${escape(p.website)}" target="_blank" rel="noopener noreferrer">View website ${icon('external')}</a>` : ''}
      </div>
    </div>`);
}

// Delegated events keep repeated cards and dialogs consistent without a UI framework.
document.addEventListener('click', event => {
  const target = event.target.closest('button, a'); if (!target) return;
  if (target.dataset.view) { if (dialog.open) dialog.close(); navigate(target.dataset.view); }
  if (target.dataset.save) {
    const id = target.dataset.save; session.saved = session.saved.includes(id) ? session.saved.filter(s => s !== id) : [...session.saved, id]; persist();
    const openDetail = dialog.open; render(); if (openDetail) showProvider(id); toast(session.saved.includes(id) ? 'Sample provider saved to your shortlist.' : 'Provider removed from your shortlist.');
  }
  if (target.dataset.saveSuggestion) {
    const id = target.dataset.saveSuggestion;
    const gaps = careGaps(session.symptoms || [], session.treatments || []);
    const gap = gaps.find(g => g.id === id);
    if (!gap) return;
    session.savedSuggestions = session.savedSuggestions || [];
    if (!session.savedSuggestions.some(s => s.id === id)) session.savedSuggestions.push(gap);
    persist(); render(); toast('Suggestion saved.');
  }
  if (target.dataset.saveAskSuggestion) {
    const id = target.dataset.saveAskSuggestion;
    session.savedSuggestions = session.savedSuggestions || [];
    if (!session.savedSuggestions.some(s => s.id === id)) {
      session.savedSuggestions.push({
        id,
        title: target.dataset.saveCategory,
        detail: target.dataset.saveContext || 'Question for your next appointment',
        question: target.dataset.saveQuestion,
        diagnosis: focusedCondition(),
      });
      persist();
      target.setAttribute('aria-pressed', 'true');
      target.setAttribute('aria-label', 'Unsave question');
      target.classList.add('is-saved');
      target.innerHTML = icon('check');
      // update nav count without full re-render
      document.querySelectorAll('[data-view="saved-suggestions"] .nav-count').forEach(el => { el.textContent = (session.savedSuggestions || []).length; });
      toast('Suggestion saved.');
    } else {
      session.savedSuggestions = session.savedSuggestions.filter(s => s.id !== id);
      persist();
      target.setAttribute('aria-pressed', 'false');
      target.setAttribute('aria-label', 'Save question');
      target.classList.remove('is-saved');
      target.innerHTML = icon('bookmark');
      document.querySelectorAll('[data-view="saved-suggestions"] .nav-count').forEach(el => { el.textContent = (session.savedSuggestions || []).length; });
      toast('Suggestion removed.');
    }
  }
  if (target.dataset.unsaveSuggestion) {
    session.savedSuggestions = (session.savedSuggestions || []).filter(s => s.id !== target.dataset.unsaveSuggestion);
    persist(); render(); toast('Suggestion removed.');
  }
  if (target.dataset.provider) showProvider(target.dataset.provider);
  if (target.dataset.agentProvider) showAgentProvider(target.dataset.agentProvider);
  if (target.dataset.findSlots) {
    const id = target.dataset.findSlots;
    const p = agentProviderCache[id];
    if (!p) return;
    bookingCache[id] = { loading: true, error: null, results: null };
    showAgentProvider(id);
    findAppointmentSlots({
      provider: p,
      location: locations[session.profile.location]?.label || session.profile.location,
      condition: findCareCondition(),
    }).then(results => {
      bookingCache[id] = { loading: false, error: null, results };
      if (dialog.open) showAgentProvider(id);
    }).catch(err => {
      bookingCache[id] = { loading: false, error: err.message, results: null };
      if (dialog.open) showAgentProvider(id);
      console.error('Agent 2:', err);
    });
  }

  if (target.dataset.resourceTab !== undefined) { resourcesTab = target.dataset.resourceTab; render(); }
  if (target.dataset.sqTab !== undefined) { savedQuestionsTab = target.dataset.sqTab; render(); }
  if (target.dataset.book) showBooking(target.dataset.book);
  if (target.dataset.chipTarget) { const inp = document.getElementById(target.dataset.chipTarget); if (inp) { inp.value = target.dataset.chipValue; inp.focus(); } }
  if (target.dataset.editProvider) { showAddProviderDialog(target.dataset.editProvider); }
  if (target.dataset.removeProvider) { session.myProviders = session.myProviders.filter(p => p.id !== target.dataset.removeProvider); persist(); if (dialog.open) dialog.close(); navigate('dashboard'); }
  if (target.dataset.editSymptom) { showAddSymptomDialog(target.dataset.editSymptom); }
  if (target.dataset.removeSymptom) { session.symptoms = session.symptoms.filter(s => s.id !== target.dataset.removeSymptom); persist(); if (dialog.open) dialog.close(); navigate('dashboard'); }
  if (target.dataset.editTreatment) { showAddTreatmentDialog(target.dataset.editTreatment); }
  if (target.dataset.removeTreatment) { session.treatments = session.treatments.filter(t => t.id !== target.dataset.removeTreatment); persist(); if (dialog.open) dialog.close(); navigate('dashboard'); }
  if (target.dataset.phone) {
    const p = providers.find(p => p.id === target.dataset.phone);
    showDialog(`<span class="sample-tag">SAMPLE PHONE ACTION</span><h2>A call, with a little preparation.</h2><p>Dr. ${p.name} is fictional. The number below is a reserved example number, not a care office.</p><p>For a real appointment, use your insurer’s directory to find an office number and verify your exact plan.</p><a class="primary" href="tel:${p.phone}">Open phone app · sample number ${p.phone}</a><p class="small muted">This demonstrates a phone link. It will not connect you to a real provider.</p>`);
  }
  if (target.dataset.cancel !== undefined) { session.appointments.splice(Number(target.dataset.cancel), 1); persist(); render(); toast('Demo appointment removed.'); }
  switch (target.dataset.action) {
    case 'close': dialog.close(); break;
    case 'walkthrough-start': dialog.close(); profileForm(); break;
    case 'home': navigate('welcome'); break;
    case 'demo': session.profile = { ...demoProfile }; persist(); navigate('dashboard'); prefetchAllConditions(); break;
    case 'walkthrough': tourStart(); break;
    case 'onboard': profileForm(); break;
    case 'profile': profileForm(true); break;
    case 'about': about(); break;
    case 'find': navigate('providers'); break;
    case 'go-generate-questions': navigate('dashboard'); askDoctorState = 'loading'; askDoctorResults = null; askDoctorError = null; render(); runAskDoctor(); break;
    case 'reset-filters': filters = initialFilters(); render(); break;
    case 'compare': showComparison(); break;
    case 'clear-compare': comparison = []; render(); break;
    case 'clear-session': session = { profile: null, saved: [], savedSuggestions: [], appointments: [], tasks: [], myProviders: [], symptoms: [], treatments: [] }; comparison = []; askDoctorState = 'idle'; askDoctorResults = null; askDoctorError = null; persist(); dialog.close(); navigate('welcome'); break;
    case 'run-find-care': allConditions().forEach(c => fetchAIForCondition(c)); break;
    case 'run-fetch-resources': resourcesCache = { results: null, loading: false, error: null }; fetchResources(); break;
    case 'check-ask-doctor': {
        const hasDash = (session.symptoms||[]).length > 0 || (session.treatments||[]).length > 0 || (session.myProviders||[]).length > 0;
        if (!hasDash) {
          showDialog(`<div class="personalize-prompt">
            <h2>Get more out of ally AI</h2>
            <p>Your suggestions will be way more personal if you add your symptoms and treatments to your dashboard below first.</p>
            <div class="personalize-actions">
              <button class="primary" data-action="personalize-dashboard">Personalize my dashboard</button>
              <button class="text-button" data-action="run-ask-doctor">Generate anyway</button>
            </div>
          </div>`);
        } else {
          askDoctorState = 'loading'; askDoctorResults = null; askDoctorError = null; render(); runAskDoctor();
        }
        break;
      }
      case 'personalize-dashboard': dialog.close(); navigate('dashboard'); requestAnimationFrame(() => { document.getElementById('dash-cards')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); break;
      case 'run-ask-doctor': if (dialog.open) dialog.close(); askDoctorState = 'loading'; askDoctorResults = null; askDoctorError = null; render(); runAskDoctor(); break;
    case 'add-provider': showAddProviderDialog(); break;
    case 'add-symptom': showAddSymptomDialog(); break;
    case 'add-treatment': showAddTreatmentDialog(); break;
    case 'find-aid': showFindAidDialog(target.dataset.treatment); break;
  }
});
document.addEventListener('change', event => {
  const el = event.target;
  if (el.dataset.filter) { filters[el.dataset.filter] = el.type === 'checkbox' ? el.checked : el.value; document.querySelector('#provider-results').innerHTML = providerResults(); }
  if (el.dataset.compare) {
    if (el.checked && comparison.length === 3) { el.checked = false; toast('Compare up to three providers. Uncheck one to choose another.'); return; }
    comparison = el.checked ? [...comparison, el.dataset.compare] : comparison.filter(id => id !== el.dataset.compare);
    document.querySelector('.compare-bar')?.remove(); if (comparison.length) app.insertAdjacentHTML('beforeend', compareBar());
  }
  if (el.dataset.task) { session.tasks = el.checked ? [...session.tasks, el.dataset.task] : session.tasks.filter(t => t !== el.dataset.task); persist(); const count = document.querySelector('.next-steps > .small'); count.textContent = `${session.tasks.length} of 3 steps checked · just for you`; }
  if (el.id === 'resource-topic') { resourceTopic = el.value; document.querySelector('#resource-results').innerHTML = resourceResults(); }
  if (el.id === 'condition-filter') { switchCondition(el.value); }
});
document.addEventListener('input', event => {
  if (event.target.id === 'provider-search') { filters.query = event.target.value; document.querySelector('#provider-results').innerHTML = providerResults(); }
  if (event.target.id === 'resource-search') { resourceQuery = event.target.value; document.querySelector('#resource-results').innerHTML = resourceResults(); }
});
document.addEventListener('submit', event => {
  if (event.target.id === 'profile-form') { event.preventDefault(); const fd = new FormData(event.target); const profileData = Object.fromEntries(fd); profileData.conditions = fd.getAll('conditions'); delete profileData.condition; if (!profileData.conditions.length) { toast('Please select at least one diagnosis.'); return; } session.profile = profileData; activeCondition = null; for (const k in aiCache) delete aiCache[k]; for (const k in bookingCache) delete bookingCache[k]; agentProviderCache = {}; comparison = []; resourcesCache = { results: null, loading: false, error: null }; resourcesTab = 'all'; savedQuestionsTab = 'all'; persist(); dialog.close(); navigate('dashboard'); prefetchAllConditions(); }
  if (event.target.id === 'booking-form') {
    event.preventDefault(); const id = event.target.dataset.id; const values = Object.fromEntries(new FormData(event.target));
    if (!session.appointments.some(a => a.id === id && a.date === values.date && a.time === values.time)) session.appointments.push({ id, ...values });
    persist(); dialog.close(); navigate('dashboard'); toast('Demo appointment added. This is not a real booking.');
  }
  if (event.target.id === 'add-provider-form') {
    event.preventDefault();
    const fd = Object.fromEntries(new FormData(event.target));
    const item = { id: event.target.dataset.editId || Date.now().toString(), name: fd.name.trim(), office: (fd.office || '').trim(), specialty: (fd.specialty || '').trim(), isCurrent: fd.isCurrent === 'true', inNetwork: 'inNetwork' in fd };
    if (event.target.dataset.editId) { session.myProviders = session.myProviders.map(p => p.id === item.id ? item : p); } else { session.myProviders = [...session.myProviders, item]; }
    persist(); dialog.close(); renderKeepScroll();
  }
  if (event.target.id === 'add-symptom-form') {
    event.preventDefault();
    const fd = Object.fromEntries(new FormData(event.target));
    const editId = event.target.dataset.editId;
    session.symptoms = session.symptoms || [];
    if (editId) {
      const name = fd.name?.trim();
      if (!name) return;
      const existing = session.symptoms.find(s => s.id === editId);
      const newSeverity = Number(fd.severity) || 1;
      const severityHistory = [...(existing?.severityHistory || [])];
      if (existing && existing.severity !== newSeverity) {
        severityHistory.push({ date: Date.now(), severity: existing.severity });
      }
      const item = { id: editId, name, severity: newSeverity, addedAt: existing?.addedAt || Date.now(), severityHistory };
      session.symptoms = session.symptoms.map(s => s.id === editId ? item : s);
    } else {
      let items = [];
      try { items = JSON.parse(fd.symptomData || '[]'); } catch(e) {}
      items.forEach(({ name, severity }) => {
        if (name?.trim()) session.symptoms.push({ id: crypto.randomUUID(), name: name.trim(), severity: Number(severity) || 1, addedAt: Date.now(), severityHistory: [] });
      });
    }
    persist(); dialog.close(); renderKeepScroll();
  }
  if (event.target.id === 'add-treatment-form') {
    event.preventDefault();
    const fd = Object.fromEntries(new FormData(event.target));
    const tEditId = event.target.dataset.editId;
    if (tEditId) {
      // Edit mode: single item
      const tExisting = session.treatments.find(t => t.id === tEditId);
      const newStatus = fd.status || 'unknown';
      const statusHistory = [...(tExisting?.statusHistory || [])];
      if (tExisting && tExisting.status !== newStatus) statusHistory.push({ date: Date.now(), status: tExisting.status });
      const item = { id: tEditId, name: fd.name.trim(), type: fd.type || 'Medication', status: newStatus, sideEffects: 'sideEffects' in fd, sideEffectsDetail: ('sideEffects' in fd && fd.sideEffectsDetail?.trim()) ? fd.sideEffectsDetail.trim() : '', addedAt: tExisting?.addedAt || Date.now(), statusHistory };
      session.treatments = session.treatments.map(t => t.id === item.id ? item : t);
    } else {
      // Add mode: multi-item from staged list
      const items = JSON.parse(fd.treatmentData || '[]');
      items.forEach(({ name, type, status, sideEffects, sideEffectsDetail }) => {
        if (name?.trim()) session.treatments.push({ id: crypto.randomUUID(), name: name.trim(), type: type || 'Medication', status: status || 'unknown', sideEffects: !!sideEffects, sideEffectsDetail: sideEffectsDetail?.trim() || '', addedAt: Date.now(), statusHistory: [] });
      });
    }
    persist(); dialog.close(); renderKeepScroll();
  }
});
dialog.addEventListener('click', e => { if (e.target === dialog && (e.clientX < dialog.getBoundingClientRect().left || e.clientX > dialog.getBoundingClientRect().right || e.clientY < dialog.getBoundingClientRect().top || e.clientY > dialog.getBoundingClientRect().bottom)) dialog.close(); });
// ============================================================
// SPOTLIGHT TOUR
// ============================================================

function tourFakeProviderHTML() {
  return `<div id="tour-fake-provider-wrap"><div class="results-toolbar"><p role="status"><strong>8</strong> providers found <span>· Salt Lake City, UT</span></p></div><div class="provider-grid"><article class="provider-card" id="tour-fake-provider"><div class="provider-top"><div class="avatar teal">MC</div><div class="provider-name"><h3>Dr. Maya Chen</h3><p>Rheumatology</p></div><button class="icon-button save" aria-label="Save Dr. Maya Chen">${icon('bookmark')}</button></div><div class="provider-facts"><span class="rating">★ 4.8</span><span class="network match">${icon('check')} In network</span><span>${icon('pin')} 2.4 mi</span><span>${icon('clock')} 12 days</span></div><p class="provider-description">Accepts Blue Cross Blue Shield PPO. Specializes in autoimmune and connective tissue conditions.</p><div class="provider-bottom"><span></span><button class="text-button">View details ${icon('arrow')}</button></div></article></div></div>`;
}

const TOUR_STEPS = [
  // 1 — Your dashboard
  {
    view: 'dashboard',
    selector: '.dash-cards',
    navSelector: '[data-view="dashboard"]',
    title: 'Your dashboard',
    body: 'This is your home base in ally. Add your current providers, symptoms, and treatments to track patterns in your autoimmune condition, so ally can give you more relevant suggestions over time.',
  },
  // 2 — Ask your doctor about
  {
    view: 'dashboard',
    selector: '#dash-ask',
    navSelector: '[data-view="dashboard"]',
    title: 'Ask your doctor about',
    body: 'Generate a personalized list of questions for your next appointment. ally looks at your diagnosis, symptoms, and treatments to identify gaps in your care and give you the words to bring them up.',
    before() {
      askDoctorState = 'done';
      askDoctorResults = {
        gaps: [
          { title: 'Joint pain getting worse', why: 'Your pain is significant but no imaging has been ordered.', questions: ['Should we do imaging on my joints now?', 'Is my pain level a sign of flare?'] },
          { title: 'Medication only partly helping', why: 'Hydroxychloroquine is not fully working for you.', questions: ['What can we adjust or add to my treatment?', 'How long before we try something else?'] },
          { title: 'Fatigue with no clear cause', why: 'Your fatigue may be tied to disease activity.', questions: ['Could my fatigue mean my lupus is more active?', 'What labs would show that?'] },
        ],
      };
      render();
      requestAnimationFrame(() => { document.querySelector('.gap-card')?.setAttribute('open', ''); });
    },
  },
  // 3 — Find care
  {
    view: 'providers',
    selector: '#tour-fake-provider',
    navSelector: '[data-view="providers"]',
    title: 'Find care',
    body: 'Search for specialists who accept your insurance and are near you. Save any provider you want to follow up with and they will appear in your Saved providers list.',
    before() {
      const resultsContainer = document.querySelector('#provider-results');
      if (resultsContainer) { resultsContainer.innerHTML = tourFakeProviderHTML(); }
      else { const main = document.querySelector('#main'); if (main) main.insertAdjacentHTML('beforeend', tourFakeProviderHTML()); }
    },
  },
  // 4 — Saved questions
  {
    view: 'saved-suggestions',
    selector: '.care-gap-card',
    navSelector: '[data-view="saved-suggestions"]',
    title: 'Saved questions',
    body: 'Any question you save from Ask your doctor collects here. Pull up this page right before your appointment so you walk in knowing exactly what to ask.',
    before() {
      session.savedSuggestions = [{ id: 'tour-sq1', diagnosis: 'Lupus (SLE)', title: 'Symptoms', detail: 'Joint pain severity', question: 'My joint pain has been rated significant. What tests or imaging should we consider at this stage?' }];
      render();
    },
  },
  // 5 — Learn and prepare
  {
    view: 'resources',
    selector: '.resource-tools',
    navSelector: '[data-view="resources"]',
    title: 'Learn and prepare',
    body: 'Browse educational resources matched to your diagnosis from trusted sources like NIH. Use these to better understand your condition before your next visit.',
  },
]

function tourStart() {
  if (_activeTour) return;
  if (dialog.open) dialog.close();

  _tourSavedSession = JSON.parse(JSON.stringify(session));
  _tourSavedAskState = askDoctorState;
  _tourSavedAskResults = askDoctorResults;

  // Inject fake demo data so tour has content to show
  session.profile = { conditions: ['Lupus (SLE)'], condition: 'Lupus (SLE)', insurance: 'Blue Cross Blue Shield', location: 'slc' };
  session.symptoms = [
    { id: 'tour-s1', name: 'Joint pain', severity: 3 },
    { id: 'tour-s2', name: 'Fatigue', severity: 2 },
    { id: 'tour-s3', name: 'Brain fog', severity: 1 },
  ];
  session.treatments = [{ id: 'tour-t1', name: 'Hydroxychloroquine', type: 'Medication', status: 'partial' }];
  session.saved = [];
  session.savedSuggestions = [];
  askDoctorState = 'idle';
  askDoctorResults = null;
  for (const k in aiCache) delete aiCache[k];

  _activeTour = new Tour();
  _activeTour.mount();
  navigate('dashboard');
  requestAnimationFrame(() => requestAnimationFrame(() => tourGoStep(0)));
}

function tourEnd() {
  if (!_activeTour) return;
  document.querySelector('#tour-fake-provider-wrap')?.remove();
  _activeTour.unmount();
  _activeTour = null;

  // Restore real session
  if (_tourSavedSession) {
    Object.keys(session).forEach(k => delete session[k]);
    Object.assign(session, _tourSavedSession);
    _tourSavedSession = null;
  }
  askDoctorState = _tourSavedAskState || 'idle';
  askDoctorResults = _tourSavedAskResults || null;
  // Clear any AI cache entries populated during the tour
  for (const k in aiCache) delete aiCache[k];
  // Mirror the home-page "Get started" (data-action="onboard") behavior:
  // if the user already has a profile go straight to their dashboard,
  // otherwise land back on welcome and open the profile-setup dialog.
  navigate('welcome');
  profileForm();
}

async function tourGoStep(n) {
  if (!_activeTour) return;
  _tourStep = n;

  // Always clean up injected elements before each step
  document.querySelector('#tour-fake-provider-wrap')?.remove();

  const step = TOUR_STEPS[n];

  // Navigate if this step requires a different view
  if (step.view && step.view !== view) {
    navigate(step.view);
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(r));
  }

  // Run before hook (may call render())
  if (step.before) {
    step.before();
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(r));
  }

  _activeTour.highlight(step.selector, step.navSelector);
  _activeTour.showTooltip({
    step: n + 1,
    total: TOUR_STEPS.length,
    title: step.title,
    body: step.body,
    isLast: n === TOUR_STEPS.length - 1,
    onNext: () => n < TOUR_STEPS.length - 1 ? tourGoStep(n + 1) : tourEnd(),
    onPrev: n > 0 ? () => tourGoStep(n - 1) : null,
    onDismiss: tourEnd,
    hint: step.tooltipHint,
  });
}


render();
