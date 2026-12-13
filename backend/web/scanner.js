const form = document.querySelector('#scan-form');
const input = document.querySelector('#mint');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const emptyReport = document.querySelector('#empty-report');
const buttons = document.querySelectorAll('button');
const riskLabels = { LOW_RISK: 'Low risk', MEDIUM_RISK: 'Medium risk', HIGH_RISK: 'High risk' };
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const smallPrice = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumSignificantDigits: 4,
});

function money(value, asPrice = false) {
  if (!Number.isFinite(value)) return 'Unavailable';
  return (asPrice && value > 0 && value < 1 ? smallPrice : dollars).format(value);
}

function poolAge(seconds) {
  if (!Number.isFinite(seconds)) return 'Unavailable';
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)} d`;
  if (seconds >= 3600) return `${Math.floor(seconds / 3600)} h`;
  if (seconds >= 60) return `${Math.floor(seconds / 60)} min`;
  return 'Under 1 min';
}

function showResult(data) {
  const { token } = data;
  const setText = (id, text) => { document.getElementById(id).textContent = text; };
  const name = token.name || token.symbol || 'Token';
  const showSymbol = token.symbol && name.toLowerCase() !== token.symbol.toLowerCase();
  setText('token-name', showSymbol ? `${name} (${token.symbol})` : name);
  setText('token-mint', token.mint);
  setText('score', `${riskLabels[data.risk_level]} · ${data.risk_score}/100`);
  document.getElementById('risk-meter').value = data.risk_score;
  setText('price', money(data.price_usd, true));
  setText('liquidity', money(data.liquidity_usd));
  setText('volume', money(data.volume_24h_usd));
  setText('age', poolAge(data.pool_age_seconds));

  const warnings = data.warning_flags.length ? data.warning_flags : ['No risk signals reported by the scanner.'];
  document.getElementById('warnings').replaceChildren(...warnings.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  result.hidden = false;
  emptyReport.hidden = true;
}

for (const button of document.querySelectorAll('[data-mint]')) {
  button.addEventListener('click', () => {
    input.value = button.dataset.mint;
    form.requestSubmit();
  });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (input.readOnly) return;
  const mint = input.value.trim();
  result.hidden = true;
  emptyReport.hidden = false;
  status.classList.remove('error');
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    status.textContent = 'Enter a valid Solana mint address.';
    status.classList.add('error');
    input.focus();
    return;
  }

  status.textContent = 'Scanning token…';
  for (const button of buttons) button.disabled = true;
  input.readOnly = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch(`/api/v1/scan/${encodeURIComponent(mint)}`, { signal: controller.signal });
    if (response.status === 400) throw new Error('Enter a valid Solana mint address.');
    if (response.status === 404) throw new Error('Token not found. Check the mint address and try again.');
    if (!response.ok) throw new Error('The scan service is temporarily unavailable. Try again shortly.');
    const data = await response.json();
    if (data?.token?.mint !== mint || !Object.hasOwn(riskLabels, data.risk_level)
      || !Number.isInteger(data.risk_score) || !Array.isArray(data.warning_flags)) {
      throw new Error('The scan service returned an incomplete result. Try again.');
    }
    showResult(data);
    status.textContent = `Report ready for ${data.token.symbol || data.token.name || 'this mint'}`;
  } catch (error) {
    status.classList.add('error');
    status.textContent = controller.signal.aborted
      ? 'The scan timed out. Try again.'
      : error instanceof TypeError || error instanceof SyntaxError
        ? 'Could not reach the scan service. Try again shortly.'
        : error.message;
  } finally {
    clearTimeout(timeout);
    input.readOnly = false;
    for (const button of buttons) button.disabled = false;
  }
});
