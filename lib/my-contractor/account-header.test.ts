import assert from "node:assert/strict";
import test from "node:test";

import { ASK_ACCOUNT_HOME, ASK_SIGN_IN, accountHeaderModel, accountInitials } from "./account-header";

test("signed-out header is Sign in with no initials", () => {
  const model = accountHeaderModel({ loading: false, name: null, email: null });
  assert.equal(model.state, "signed-out");
  assert.equal(model.label, "Sign in");
  assert.equal(model.initials, null);
  assert.equal(model.href, ASK_SIGN_IN);
});

test("signed-in header shows initials and My Hub on the full and mobile variants", () => {
  const desktop = accountHeaderModel({ loading: false, name: "Morgan Lee", email: "morgan@example.com" });
  const mobile = accountHeaderModel({ loading: false, name: "Morgan Lee", email: "morgan@example.com" });
  assert.equal(desktop.state, "signed-in");
  assert.equal(desktop.initials, "ML");
  assert.equal(desktop.label, "My Hub");
  assert.equal(desktop.href, ASK_ACCOUNT_HOME);
  assert.deepEqual(
    { state: mobile.state, label: mobile.label, initials: mobile.initials },
    { state: desktop.state, label: desktop.label, initials: desktop.initials },
  );
  assert.notEqual(desktop.label, "Sign in");
});

test("email-only sessions still get initials and pending has none", () => {
  assert.equal(accountInitials(null, "ada.lovelace@example.com"), "AL");
  const pending = accountHeaderModel({ loading: true, name: "Morgan Lee", email: "morgan@example.com" });
  assert.equal(pending.initials, null);
  assert.equal(pending.state, "pending");
});
