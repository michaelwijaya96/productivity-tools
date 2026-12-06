import { test } from "node:test";
import assert from "node:assert/strict";
import { findTransition, pollMinutes, rejectComment, reviewJql, reviewTargets } from "../lib/review.ts";

test("reviewJql defaults to Code Review tickets owned by someone else", () => {
  assert.equal(
    reviewJql({}, null),
    `status in ("Code Review") AND (assignee is EMPTY OR assignee != currentUser()) ORDER BY updated ASC`,
  );
});

test("reviewJql honours statuses and projects", () => {
  assert.equal(
    reviewJql({ JIRA_REVIEW_STATUS: "Code Review, In Review" }, new Set(["CRD", "OPS"])),
    `status in ("Code Review", "In Review") AND (assignee is EMPTY OR assignee != currentUser()) AND project in ("CRD", "OPS") ORDER BY updated ASC`,
  );
  assert.match(reviewJql({ JIRA_REVIEW_STATUS: 'Say "hi"' }, null), /status in \("Say \\"hi\\""\)/);
});

test("reviewJql lets a custom query replace everything", () => {
  assert.equal(reviewJql({ JIRA_REVIEW_JQL: " reviewer = currentUser() " }, new Set(["CRD"])), "reviewer = currentUser()");
});

test("pollMinutes", () => {
  assert.equal(pollMinutes({}), 5);
  assert.equal(pollMinutes({ JIRA_REVIEW_POLL_MINUTES: "2" }), 2);
  assert.equal(pollMinutes({ JIRA_REVIEW_POLL_MINUTES: "0" }), 0);
  assert.equal(pollMinutes({ JIRA_REVIEW_POLL_MINUTES: "soon" }), 5);
});

test("reviewTargets defaults and overrides", () => {
  assert.deepEqual(reviewTargets({}), { approve: "Staging Preparation", reject: "Development" });
  assert.deepEqual(
    reviewTargets({ JIRA_APPROVE_STATUS: " QA ", JIRA_REJECT_STATUS: "In Progress" }),
    { approve: "QA", reject: "In Progress" },
  );
});

test("findTransition matches the destination status, then the transition name, ignoring case and spaces", () => {
  const ts = [
    { id: "11", name: "Send back", to: { name: "Development" } },
    { id: "21", name: "Ship it", to: { name: "Staging  Preparation" } },
    { id: "31", name: "Development", to: { name: "Blocked" } },
  ];
  assert.equal(findTransition(ts, "staging preparation")?.id, "21");
  assert.equal(findTransition(ts, "Development")?.id, "11"); // destination wins over a transition with that name
  assert.equal(findTransition(ts, "Ship it")?.id, "21");
  assert.equal(findTransition(ts, "Done"), null);
});

test("rejectComment", () => {
  assert.equal(rejectComment("  Missing tests for null credits \n"), "Code review: changes requested.\n\nMissing tests for null credits");
});
