import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ZALO_WIN_REQUIRED_VERSION,
  normalizeAgentVersion,
  versionAtLeast,
  zaloWinVersionStatus,
} from "../src/lib/zalo-win-version";

test("normalize agent version", () => {
  assert.equal(normalizeAgentVersion("1.1.0"), "1.1.0");
  assert.equal(normalizeAgentVersion("v1.1.0-local"), "1.1.0");
  assert.equal(normalizeAgentVersion("bad"), "");
});

test("versionAtLeast so sánh semver", () => {
  assert.equal(versionAtLeast("1.1.0", "1.1.0"), true);
  assert.equal(versionAtLeast("1.2.0", "1.1.0"), true);
  assert.equal(versionAtLeast("1.0.9", "1.1.0"), false);
  assert.equal(versionAtLeast("", "1.1.0"), false);
});

test("zaloWinVersionStatus phản ánh online + version", () => {
  assert.equal(zaloWinVersionStatus("", false).label, "offline");
  assert.equal(zaloWinVersionStatus("", true).updated, false);
  assert.equal(zaloWinVersionStatus(ZALO_WIN_REQUIRED_VERSION, true).updated, true);
  assert.equal(zaloWinVersionStatus("1.0.0", true).updated, false);
});
