import { describe, expect, it } from "vitest";

import { snapTime } from "../src/ui/time.ts";

describe("snapTime", () => {
  it("rounds to the nearest step counted from min", () => {
    expect(snapTime("10:07", undefined, undefined, 15)).toBe("10:00");
    expect(snapTime("10:08", undefined, undefined, 15)).toBe("10:15");
    expect(snapTime("09:20", "09:10", "17:00", 30)).toBe("09:10");
    expect(snapTime("09:30", "09:10", "17:00", 30)).toBe("09:40");
  });

  it("keeps the time inside min and max", () => {
    expect(snapTime("07:00", "09:00", "17:00", 30)).toBe("09:00");
    expect(snapTime("23:50", "09:00", "17:00", 30)).toBe("17:00");
    expect(snapTime("16:59", "09:00", "16:50", 20)).toBe("16:40");
  });

  it("uses 15 minutes when there is no step", () => {
    expect(snapTime("23:59")).toBe("23:45");
  });
});
