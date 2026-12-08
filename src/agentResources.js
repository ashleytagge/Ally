/**
 * Agent Resources — Condition Research Finder
 * Posts the user's conditions to /api/agent-resources and returns
 * peer-reviewed resources per condition plus interaction research
 * when the user has multiple diagnoses.
 *
 * Returns:
 * {
 *   resources: [{ title, source, summary, url, condition, type }],
 *   interactions: [{ title, source, summary, url, conditions, type }]
 * }
 */
export async function fetchConditionResources({ conditions }) {
  const res = await fetch('/Ally/api/agent-resources', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conditions }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err.error || `Resources agent returned ${res.status}`);
  }

  return res.json();
}
