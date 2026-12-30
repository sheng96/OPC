import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { expect, it } from "vitest";
import localCapabilities from "../apps/remote-desktop/localCapabilities.cjs";
import managedBrowser from "../apps/remote-desktop/managedBrowserCapability.cjs";
import { LocalCapabilityHub } from "../services/server/src/localCapabilityHub";
import { findBrowserExecutable } from "../services/server/src/serverBrowser";
import { decodeDesktopValue } from "@opc/shared/desktopTransport";

const executablePath = findBrowserExecutable();
if (process.env.BUDDY_CHROMIUM_PATH?.trim() && !executablePath)
  throw new Error("BUDDY_CHROMIUM_PATH 指定的浏览器不存在");

it.skipIf(!executablePath)(
  "两个独立真实浏览器经客户端与服务端通道完成任务，仅目标浏览器发生变化",
  async () => {
    const dir = fs.mkdtempSync(
      path.join(os.tmpdir(), "buddy-browser-routing-"),
    );
    const server = createServer((request, response) => {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        `<title>${request.url === "/b" ? "Browser B" : "Browser A"}</title><input aria-label="搜索词"><button onclick="document.querySelector('p').textContent=document.querySelector('input').value">显示</button><p>初始内容</p>`,
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const providers = {};
    const clients = {};
    for (const id of ["a", "b"]) {
      providers[id] = managedBrowser.createManagedBrowserCapability({
        executablePath,
        profileDir: path.join(dir, id, "profile"),
        headless: true,
        inputMode: "instant",
        launchTimeoutMs: 45_000,
      });
      clients[id] = localCapabilities.createLocalCapabilityService({
        prefsPath: path.join(dir, id, "prefs.json"),
        browser: providers[id],
      });
      clients[id].setConfig({
        browser: { allowAllDomains: true, requireApprovalFor: [] },
      });
      clients[id].setEnabled("browser", id === "a");
    }
    const devices = ["a", "b"].map((deviceId) => ({
      deviceId,
      deviceName: deviceId,
      tier: "desktop",
    }));
    const dispatched = [];
    const hub = new LocalCapabilityHub({
      listConnectedDevices: () => devices,
      sendDeviceEvent(deviceId, _topic, frame) {
        const request = decodeDesktopValue(frame.payload);
        dispatched.push({ deviceId, action: request.action });
        void clients[deviceId]
          .invokeTask(request)
          .then((result) =>
            hub.handleResponse(request.requestId, result, deviceId),
          );
      },
    });
    const invoke = (action, args = {}) =>
      hub.invoke({ capability: "browser", taskId: "t1", action, args });
    try {
      await providers.b.invoke({
        capability: "browser",
        action: "open",
        args: { url: baseUrl + "/b" },
      });
      await invoke("open", { url: baseUrl + "/a" });
      const snapshot = await invoke("snapshot");
      expect(snapshot.title).toBe("Browser A");
      const input = snapshot.elements.find(
        (element) => element.tag === "input",
      );
      const button = snapshot.elements.find(
        (element) => element.tag === "button",
      );
      expect(input).toBeDefined();
      expect(button).toBeDefined();
      clients.b.setEnabled("browser", true);
      devices.reverse();
      await invoke("fill", {
        ref: input.ref.replace(/^@/, ""),
        value: "仅写入目标浏览器",
      });
      await invoke("click", { ref: button.ref.replace(/^@/, "") });
      expect((await invoke("read")).text).toContain("仅写入目标浏览器");
      const other = await providers.b.invoke({
        capability: "browser",
        action: "read",
      });
      expect(other.title).toBe("Browser B");
      expect(other.text).toContain("初始内容");
      expect(other.text).not.toContain("仅写入目标浏览器");
      hub.disconnectDevice("a");
      clients.a.disconnectTasks();
      await expect(
        invoke("click", { ref: button.ref.replace(/^@/, "") }),
      ).rejects.toThrow("页面快照");
      expect((await invoke("snapshot")).title).toBe("Browser A");
      await hub.disposeTask("t1");
      await expect(
        hub.invoke({ capability: "browser", taskId: "t2", action: "open" }),
      ).rejects.toThrow("多台电脑");
      expect(
        dispatched
          .filter((item) => !["state", "releaseTask"].includes(item.action))
          .every((item) => item.deviceId === "a"),
      ).toBe(true);
    } finally {
      hub.dispose();
      for (const client of Object.values(clients)) await client.stop();
      for (const client of Object.values(clients)) client.dispose();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    }
  },
  90_000,
);
