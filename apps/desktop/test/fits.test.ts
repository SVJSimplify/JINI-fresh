import { describe, expect, it } from "vitest";
import { fits } from "../src/fits";

describe("the name on a button and what was said", () => {
  it.each([["Start with Windows", "start with windows", 3], ["Listen for “Hey Jini”", "listen for hey jini", 3], ["Ask me more often, also before Jini uses an app", "ask me more often", 2], ["What should Jini call you?", "call you", 2], ["Let things move", "things move", 2], ["Stay while something is scheduled", "staying while scheduled", 1], ["Save", "save the world", 0], ["Snow", "wifi", 0], ["", "x", 0]])("%s / %s", (name, said, how) => {
    expect(fits(name, said)).toBe(how);
  });
});
