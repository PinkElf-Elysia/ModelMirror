import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const scriptPath = path.resolve(import.meta.dirname, "inspect-json.mjs");

function completeModels(ids) {
  return {
    data: ids.map((id) => ({ id })),
    total_count: ids.length,
    links: { next: null },
  };
}

function market(entries) {
  return {
    data: {
      models: entries.map((entry) =>
        typeof entry === "string"
          ? { endpoint: { model_variant_slug: entry } }
          : {
              output_modalities: entry.output_modalities,
              endpoint: { model_variant_slug: entry.id },
            },
      ),
    },
  };
}

function compare(t, modelIds, marketIds) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "openrouter-coverage-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const modelsPath = path.join(directory, "models.json");
  const marketPath = path.join(directory, "market.json");
  fs.writeFileSync(modelsPath, JSON.stringify(completeModels(modelIds)));
  fs.writeFileSync(marketPath, JSON.stringify(market(marketIds)));
  return spawnSync(
    process.execPath,
    [scriptPath, modelsPath, "data", "compare-market", marketPath],
    { encoding: "utf8" },
  );
}

test("rejects equal-sized model and market sets with different identities", (t) => {
  const result = compare(t, ["vendor/a", "vendor/b"], ["vendor/a", "vendor/c"]);
  assert.equal(result.status, 2);
  assert.deepEqual(JSON.parse(result.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 2,
    market_unique_base_models: 2,
    missing_from_market: ["vendor/b"],
    exempt_missing_from_market: [],
    market_only: ["vendor/c"],
    exempt_market_only: [],
    complete: false,
  });
});

test("folds only Batch market variants and preserves free and alias identities", (t) => {
  const result = compare(
    t,
    ["vendor/a", "vendor/a:batch", "vendor/a:free", "~vendor/a"],
    ["vendor/a", "vendor/a:batch", "vendor/a:free", "~vendor/a"],
  );
  assert.equal(result.status, 0, result.stderr);
  const coverage = JSON.parse(result.stdout);
  assert.equal(coverage.complete, true);
  assert.equal(coverage.source_non_batch_models, 3);
  assert.equal(coverage.market_unique_base_models, 3);
});

test("ignores market cards backed only by a Batch endpoint", (t) => {
  const result = compare(
    t,
    ["vendor/a", "vendor/b:batch"],
    ["vendor/a", "vendor/b:batch"],
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 1,
    market_unique_base_models: 1,
    missing_from_market: [],
    exempt_missing_from_market: [],
    market_only: [],
    exempt_market_only: [],
    complete: true,
  });
});

test("records allowlisted endpoint-less models omitted from market while still rejecting unallowlisted gaps", (t) => {
  const allowed = compare(
    t,
    ["vendor/a", "openai/gpt-5.6-cyber"],
    ["vendor/a"],
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(JSON.parse(allowed.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 2,
    market_unique_base_models: 1,
    missing_from_market: [],
    exempt_missing_from_market: ["openai/gpt-5.6-cyber"],
    market_only: [],
    exempt_market_only: [],
    complete: true,
  });

  const rejected = compare(
    t,
    ["vendor/a", "openai/gpt-5.6-cyber", "vendor/b"],
    ["vendor/a"],
  );
  assert.equal(rejected.status, 2);
  assert.deepEqual(JSON.parse(rejected.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 3,
    market_unique_base_models: 1,
    missing_from_market: ["vendor/b"],
    exempt_missing_from_market: ["openai/gpt-5.6-cyber"],
    market_only: [],
    exempt_market_only: [],
    complete: false,
  });
});

test("records allowlisted Alpha 3D market-only models while rejecting non-3D or unallowlisted extras", (t) => {
  const allowed = compare(
    t,
    ["vendor/a"],
    ["vendor/a", { id: "tencent/hy-3d-3.6", output_modalities: ["3d"] }],
  );
  assert.equal(allowed.status, 0, allowed.stderr);
  assert.deepEqual(JSON.parse(allowed.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 1,
    market_unique_base_models: 2,
    missing_from_market: [],
    exempt_missing_from_market: [],
    market_only: [],
    exempt_market_only: ["tencent/hy-3d-3.6"],
    complete: true,
  });

  const rejectedNon3d = compare(
    t,
    ["vendor/a"],
    ["vendor/a", { id: "tencent/hy-3d-3.6", output_modalities: ["text"] }],
  );
  assert.equal(rejectedNon3d.status, 2);
  assert.deepEqual(JSON.parse(rejectedNon3d.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 1,
    market_unique_base_models: 2,
    missing_from_market: [],
    exempt_missing_from_market: [],
    market_only: ["tencent/hy-3d-3.6"],
    exempt_market_only: [],
    complete: false,
  });

  const rejectedUnlisted = compare(
    t,
    ["vendor/a"],
    ["vendor/a", { id: "vendor/other-3d", output_modalities: ["3d"] }],
  );
  assert.equal(rejectedUnlisted.status, 2);
  assert.deepEqual(JSON.parse(rejectedUnlisted.stdout), {
    comparison: "exact-id-set-v1",
    source_non_batch_models: 1,
    market_unique_base_models: 2,
    missing_from_market: [],
    exempt_missing_from_market: [],
    market_only: ["vendor/other-3d"],
    exempt_market_only: [],
    complete: false,
  });
});

test("rejects duplicate or missing general model identities", (t) => {
  const duplicate = compare(t, ["vendor/a", "vendor/a"], ["vendor/a"]);
  assert.equal(duplicate.status, 2);
  assert.match(duplicate.stderr, /duplicate non-Batch identities/);

  const missing = compare(t, ["vendor/a", ""], ["vendor/a"]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /has no model identity/);

  const missingMarketIdentity = compare(t, ["vendor/a"], [""]);
  assert.equal(missingMarketIdentity.status, 2);
  assert.match(missingMarketIdentity.stderr, /Market record 0 has no model identity/);
});
