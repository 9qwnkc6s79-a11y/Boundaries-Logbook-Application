import assert from 'node:assert/strict';
import {
  MASKED_DOLLARS,
  MASKED_PERCENT,
  MASKED_THOUSANDS,
  formatLaborPercent,
  formatSalesAmount,
  formatSignedCash,
  resolveHideSales,
} from '../utils/hideSales.ts';

assert.equal(resolveHideSales({ search: '?demo=1', stored: '0', vercelEnv: 'production' }), true);
assert.equal(resolveHideSales({ search: '?demo=1', stored: null, vercelEnv: 'production' }), true);
assert.equal(resolveHideSales({ search: '', stored: '1', vercelEnv: 'production' }), true);
assert.equal(resolveHideSales({ search: '', stored: '0', vercelEnv: 'preview' }), false);
assert.equal(resolveHideSales({ search: '', stored: null, vercelEnv: 'preview' }), true);
assert.equal(resolveHideSales({ search: '', stored: null, vercelEnv: 'production' }), false);
assert.equal(resolveHideSales({ search: '', stored: null, vercelEnv: '' }), false);
assert.equal(resolveHideSales({ search: '?demo=0', stored: null, vercelEnv: 'production' }), false);

const sample = 18432.55;
assert.equal(
  formatSalesAmount(sample, false, 'locale'),
  `$${sample.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
);
assert.equal(formatSalesAmount(sample, true, 'locale'), MASKED_DOLLARS);
assert.equal(formatSalesAmount(sample, true, 'cents'), MASKED_DOLLARS);
assert.equal(formatSalesAmount(sample, true, 'currency'), MASKED_DOLLARS);
assert.equal(formatSalesAmount(sample, false, 'k'), `${Math.round(sample / 1000)}k`);
assert.equal(formatSalesAmount(sample, true, 'k'), MASKED_THOUSANDS);
assert.equal(formatSalesAmount(sample, false, 'whole'), `$${sample.toFixed(0)}`);
assert.equal(formatSalesAmount(12.5, false, 'cents'), '$12.50');
assert.equal(formatSalesAmount(null, true, 'cents', '—'), '—');
assert.equal(formatSalesAmount(0, false, 'whole'), '$0');
assert.equal(formatSalesAmount(0, true, 'whole'), MASKED_DOLLARS);

assert.equal(formatLaborPercent(21.4, false), '21.4%');
assert.equal(formatLaborPercent(21.4, true), MASKED_PERCENT);
assert.equal(formatLaborPercent(null, true), '—');

assert.equal(formatSignedCash(12.5, false), '+12.50');
assert.equal(formatSignedCash(-3, false), '-3.00');
assert.equal(formatSignedCash(12.5, true), MASKED_DOLLARS);

console.log('hide sales check passed');
