import { describe, expect, it, vi } from "vitest";

// The bundled blueprint is null when the on-chain component has not been
// built yet. Mock the generated module (not the real blueprint) so the
// missing-blueprint path is testable without breaking the real build.
vi.mock("./blueprint.generated.js", () => ({ bundledBlueprint: null }));

import { getBundledValidator, hasBundledBlueprint } from "./guardian.js";

describe("guardian with no bundled blueprint", () => {
  it("reports that no blueprint is bundled", () => {
    expect(hasBundledBlueprint()).toBe(false);
  });

  it("getBundledValidator throws a build-first error", () => {
    expect(() => getBundledValidator()).toThrow(/No blueprint was bundled/);
  });
});
