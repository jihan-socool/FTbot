import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../scripts/control-omb.ts";

it("a paired phone renames and deletes a room, and cannot change its folder or members", async () => {
  const session = await launchVerificationServer(process.env, undefined, undefined, undefined, undefined, { scripted: true });
  const { url } = session.info;
  const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
  const call = async (method: string, path: string, body: unknown, phone: boolean) => {
    const response = await fetch(url + path, {
      method,
      headers: { "content-type": "application/json", origin: url, ...(phone ? { "x-ftbot-companion": "1" } : {}) },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() as any };
  };
  try {
    const lead = (await cli("new-bot", "--name", "Sam")).bot;
    const writer = (await cli("new-bot", "--name", "Cliff")).bot;
    const created = await call("POST", "/api/groups", { name: "Launch", memberIds: [lead.id, writer.id] }, true);
    expect(created.status).toBe(201);
    const room = created.body.group;

    for (const body of [{ cwd: "/tmp" }, { memberIds: [lead.id] }, { name: "Renamed", defaultResponder: { kind: "everyone" } }]) {
      const refused = await call("PATCH", `/api/groups/${room.id}`, body, true);
      expect(refused.status, JSON.stringify(body)).toBe(403);
    }
    const renamed = await call("PATCH", `/api/groups/${room.id}`, { name: "Launch week" }, true);
    expect(renamed).toMatchObject({ status: 200, body: { group: { name: "Launch week", memberIds: [lead.id, writer.id] } } });
    expect((await call("PATCH", `/api/groups/${room.id}`, { memberIds: [lead.id] }, false)).status).toBe(200);

    expect((await call("DELETE", `/api/groups/${room.id}`, {}, true)).status).toBe(200);
    const fleet = await (await fetch(`${url}/api/bots?messages=0`, { headers: { origin: url } })).json() as any;
    expect(fleet.groups.some((group: any) => group.id === room.id)).toBe(false);
  } finally {
    await session.close();
  }
}, 120_000);
