import { describe, expect, it } from "vitest";
import { ApiError, type FtbotClient } from "./client";
import { type BusinessRecord, CrmClosed, readBusiness, readCustomer, readCustomers, readInquiries } from "./crm";

function computer(answer: (path: string) => unknown) {
  const paths: string[] = [];
  const client = {
    async api(method: string, path: string) {
      paths.push(`${method} ${path}`);
      const reply = answer(path);
      if (reply instanceof Error) throw reply;
      return reply;
    },
  } as unknown as FtbotClient;
  return { client, paths };
}

const inquiry = (id: string, at: number, excluded = false) => ({ id, at, excluded }) as BusinessRecord;

describe("a computer that keeps its figures from phones", () => {
  it("is closed when the route is missing or refused, and failed otherwise", async () => {
    for (const [status, reason] of [[403, "hidden"], [404, "old-computer"]] as const) {
      const refused = readBusiness(computer(() => new ApiError(status, "no")).client);
      await expect(refused).rejects.toBeInstanceOf(CrmClosed);
      await expect(refused).rejects.toMatchObject({ reason });
    }
    await expect(readCustomers(computer(() => new ApiError(500, "broken")).client, null)).rejects.toThrow("broken");
  });

  it("tells a deleted customer from a closed list", async () => {
    await expect(readCustomer(computer(() => new ApiError(404, "No such customer.")).client, "c1")).rejects.toThrow("No such customer.");
  });
});

describe("reading", () => {
  it("only ever asks, and passes the cursor on", async () => {
    const { client, paths } = computer(() => ({ customers: [], nextCursor: null }));
    await readCustomers(client, null);
    await readCustomers(client, "1.a b");
    expect(paths).toEqual(["GET /api/crm/customers?limit=100", "GET /api/crm/customers?limit=100&cursor=1.a%20b"]);
  });

  it("counts the period's inquiries across pages, without those left out", async () => {
    const pages = [
      { reports: [inquiry("a", 30), inquiry("b", 20, true)], nextCursor: "next" },
      { reports: [inquiry("c", 12), inquiry("d", 5)], nextCursor: "more" },
    ];
    const { client, paths } = computer((path) => pages[path.includes("cursor") ? 1 : 0]);
    const read = await readInquiries(client, 10);
    expect(read.inquiries.map((one) => one.id)).toEqual(["a", "c"]);
    expect(read.complete).toBe(true);
    expect(paths).toHaveLength(2);
  });

  it("says when there were more than it read", async () => {
    const { client } = computer(() => ({ reports: [inquiry("a", 30)], nextCursor: "again" }));
    expect((await readInquiries(client, 10)).complete).toBe(false);
  });
});
