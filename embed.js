(() => {
  'use strict';
  const script = document.currentScript;
  const websiteID = script?.getAttribute('data-website-id');
  if (!script?.src || !/^[a-f0-9]{48}$/.test(websiteID || '') || window.__hexAnalyticsEmbed) return;

  let endpoint;
  try {
    endpoint = new URL(script.getAttribute('data-stats-url') || 'https://api.hexvork.com/api/services/analytics/stats', script.src);
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) return;
    if (location.protocol === 'https:' && endpoint.protocol !== 'https:') return;
    endpoint.searchParams.set('website_id', websiteID);
    endpoint.searchParams.delete('metric');
  } catch { return; }

  window.__hexAnalyticsEmbed = true;
  const targets = {
    daily_pv: '[data-hex-analytics="daily_pv"], [data-hex-daily-pv]',
    daily_uv: '[data-hex-analytics="daily_uv"], [data-hex-daily-uv]',
    total_pv: '[data-hex-analytics="total_pv"], [data-hex-site-pv], #busuanzi_value_site_pv',
    total_uv: '[data-hex-analytics="total_uv"], [data-hex-site-uv], #busuanzi_value_site_uv',
  };

  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch(endpoint, { credentials: 'omit', headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const stats = await response.json();
      for (const [metric, selector] of Object.entries(targets)) {
        const value = stats?.[metric];
        if (!Number.isInteger(value) || value < 0) continue;
        document.querySelectorAll(selector).forEach(node => { node.textContent = String(value); });
      }
    } catch {} finally { loading = false; }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load, { once: true });
  else void load();
  addEventListener('pageshow', event => { if (event.persisted) void load(); });
  setInterval(() => { if (!document.hidden) void load(); }, 60000);
})();
