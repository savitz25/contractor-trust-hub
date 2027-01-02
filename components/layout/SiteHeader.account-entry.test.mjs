import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const header = readFileSync(join(here, 'SiteHeader.tsx'), 'utf8');
const account = readFileSync(join(here, '../../lib/my-contractor/account-header.ts'), 'utf8');

test('My Contractor and the account chip are visible on desktop, mobile, and in the drawer', () => {
  assert.equal(header.includes('CANONICAL_ACCOUNT_HREF'), false);
  assert.equal(header.includes('ONE_ACCOUNT_PRESENTATION'), false);
  assert.equal(header.includes('MY_TRUSTHUB_ACCOUNT_HREF'), false);
  assert.equal(header.includes('compact={'), false);
  assert.equal(header.includes('data-entry-path="header-verify"'), false);
  assert.equal(header.includes('data-entry-path="header-verify-mobile"'), false);
  assert.equal(header.includes('Verify a contractor'), false);
  assert.match(header, /AccountHeaderChip model=\{account\} variant="full"/);
  assert.match(header, /AccountHeaderChip model=\{account\} variant="mobile"/);
  assert.match(header, /AccountHeaderChip model=\{account\} variant="drawer"/);
  assert.match(header, /data-entry-path="header-my-contractor"/);
  assert.match(header, />\s*My Contractor\s*</);
  assert.match(header, /e\.key === "Escape"\) setOpen\(false\)/);
  assert.match(account, /https:\/\/www\.asktrusthub\.com\/my\/sign-in/);
  assert.match(account, /https:\/\/www\.asktrusthub\.com\/my"/);
  assert.match(account, /"Sign in"/);
  assert.match(account, /"My Hub"/);
});

test('local Contractor account and My Contractor stay labeled and separate', () => {
  assert.match(header, /item\.href === "\/account" && item\.label === "Account"/);
  assert.match(header, /label: "Contractor account"/);
  assert.match(header, /Optional local sign-in\. Not My TrustHub\./);
  assert.match(header, /item\.href === "\/my-contractor" && item\.label === "Saved contractors"/);
  assert.match(header, /label: "My Contractor"/);
  assert.match(header, /Local workspace on this device\./);
  assert.match(header, /MOBILE_GROUPS\.map/);
});
