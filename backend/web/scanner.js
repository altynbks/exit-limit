(() => {
  const mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
  const $ = (selector) => document.querySelector(selector);
  const badge = $('#status-badge');
  const total = $('#total-reserve');
  const poolList = $('#pool-list');
  const signal = $('#signal');
  const updatedAt = $('#updated-at');
  const refresh = $('#refresh');
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const states = {
    collecting: ['COLLECTING', 'Building a baseline from recent CoinGecko pool snapshots. No liquidity trend is available yet.'],
    observed: ['OBSERVED', 'Recent reserve readings are available. Current readings do not show the sustained drop used for a deterioration signal.'],
    deteriorating: ['DETERIORATING', 'CoinGecko reserve readings show a sustained drop of at least 20% against the recent baseline. Recheck the exit quote in the Android app.'],
    stale: ['STALE DATA', 'The last reserve snapshot is old. Treat this reading as unavailable until CoinGecko data refreshes.'],
    pool_changed: ['POOL CHANGED', 'The pool set changed, so reserve readings cannot be compared safely. A fresh baseline is needed.']
  };
  function shortAddress(address) { return `${address.slice(0, 5)}…${address.slice(-5)}`; }
  async function load() {
    refresh.disabled = true;
    badge.innerHTML = '<span class="live-dot"></span> UPDATING';
    try {
      const response = await fetch(`/api/v1/liquidity/${mint}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status === 404 ? 'No snapshot exists for the monitored token yet.' : `API returned ${response.status}.`);
      const data = await response.json();
      const state = states[data.state] ? data.state : 'collecting';
      badge.dataset.state = state;
      badge.innerHTML = `<span class="live-dot"></span> ${states[state][0]}`;
      signal.dataset.state = state;
      $('#signal-copy').textContent = states[state][1];
      const pools = data.latest?.pools || [];
      total.textContent = pools.length ? money.format(pools.reduce((sum, pool) => sum + Number(pool.reserve_usd || 0), 0)) : '—';
      poolList.replaceChildren();
      if (pools.length) {
        pools.forEach((pool, index) => {
          const row = document.createElement('div'); row.className = 'pool-row';
          const name = document.createElement('div');
          const label = document.createElement('div'); label.className = 'pool-name'; label.textContent = `CoinGecko pool ${String(index + 1).padStart(2, '0')}`;
          const address = document.createElement('div'); address.className = 'pool-address'; address.textContent = shortAddress(pool.address);
          name.append(label, address);
          const reserve = document.createElement('span'); reserve.className = 'pool-reserve'; reserve.textContent = money.format(Number(pool.reserve_usd || 0));
          row.append(name, reserve); poolList.append(row);
        });
      } else {
        const empty = document.createElement('p'); empty.className = 'loading-copy'; empty.textContent = 'Waiting for the first CoinGecko pool snapshot.'; poolList.append(empty);
      }
      updatedAt.textContent = data.latest?.observed_at ? new Date(data.latest.observed_at).toLocaleString() : 'no readings yet';
      updatedAt.dateTime = data.latest?.observed_at || '';
    } catch (error) {
      badge.dataset.state = 'stale'; badge.innerHTML = '<span class="live-dot"></span> UNAVAILABLE';
      total.textContent = '—';
      poolList.replaceChildren(); const message = document.createElement('p'); message.className = 'loading-copy'; message.textContent = error.message; poolList.append(message);
      signal.dataset.state = 'stale'; $('#signal-copy').textContent = 'Live reserve data could not be loaded. No exit or liquidity estimate is shown.';
    } finally { refresh.disabled = false; }
  }
  refresh.addEventListener('click', load);
  load();
  window.setInterval(load, 60000);
})();
