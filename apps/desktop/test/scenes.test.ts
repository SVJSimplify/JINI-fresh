import { describe, expect, it } from "vitest";
import { SCENES } from "../../../packages/core/src/look";
import { ROADS } from "../src/scenes/road";

describe("behind the first screen", () => {
  it("the core knows every road by the same name, and none that is not there", () => {
    expect(["none", ...ROADS.map((r) => r.id), "own"].sort()).toEqual(Object.keys(SCENES).sort());
  });
});
