import { describe, expect, it } from "vitest";
import { formatBytes, parseFileBlock } from "./FileCard";

describe("parseFileBlock", () => {
  it("accepts a project path with a description", () => {
    expect(parseFileBlock('{"path":".shift/deliveries/app.zip","description":"The app"}')).toEqual({ path: ".shift/deliveries/app.zip", description: "The app" });
  });
  it.each(["{", "{}", '{"path":""}', '{"path":"https://evil.test/x.zip"}', '{"path":"//evil.test/x"}', '{"path":"../secrets.txt"}', '{"path":"file:///etc/passwd"}'])("rejects %s", (code) => {
    expect("error" in parseFileBlock(code)).toBe(true);
  });
  it("formats sizes", () => { expect(formatBytes(500)).toBe("1 KB"); expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB"); });
});
