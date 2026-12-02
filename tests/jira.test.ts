import { test } from "node:test";
import assert from "node:assert/strict";
import { jiraKey, jiraStarted } from "../lib/jira-key.ts";

test("jiraKey recognises Jira tickets", () => {
  assert.equal(jiraKey("CRD-123"), "CRD-123");
  assert.equal(jiraKey("crd-77"), "CRD-77");
  assert.equal(jiraKey(" OPS2-5 "), "OPS2-5");
  assert.equal(jiraKey("https://team.atlassian.net/browse/CRD-123"), "CRD-123");
  assert.equal(jiraKey("https://team.atlassian.net/jira/software/projects/CRD/boards/1?selectedIssue=CRD-9"), "CRD-9");
  assert.equal(jiraKey("#431"), null);
  assert.equal(jiraKey("Related ticket"), null);
  assert.equal(jiraKey("https://github.com/org/repo/pull/12"), null);
  assert.equal(jiraKey(null), null);
});

test("jiraStarted formats Jira timestamps with the zone offset", () => {
  assert.equal(jiraStarted("2026-11-30", "10:00", "Asia/Jakarta"), "2026-11-30T10:00:00.000+0700");
  assert.equal(jiraStarted("2026-11-30", "10:00", "UTC"), "2026-11-30T10:00:00.000+0000");
  assert.equal(jiraStarted("2026-07-01", "09:30", "America/New_York"), "2026-07-01T09:30:00.000-0400");
  assert.equal(jiraStarted("2026-11-30", "09:30", "Asia/Kolkata"), "2026-11-30T09:30:00.000+0530");
  assert.equal(jiraStarted("2026-11-30", "10:00", "Not/AZone"), "2026-11-30T10:00:00.000+0000");
});
