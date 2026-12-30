import { app, BrowserWindow } from "electron";
import fs from "node:fs";
import path from "node:path";
import desktopCapability from "../dist/desktopCapability.cjs";
const { createDesktopCapabilityService } = desktopCapability;

const dataDir = process.argv
  .find((arg) => arg.startsWith("--data-dir="))
  ?.slice("--data-dir=".length);
if (!dataDir || !path.isAbsolute(dataDir))
  throw new Error("冒烟测试需要独立的绝对数据目录");
fs.mkdirSync(dataDir, { recursive: true });
app.setPath("userData", dataDir);
app.setName("Buddy Computer Use Check");
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-renderer-accessibility");
const report = { checks: [], ok: false };
let service;
let win;
const timeout = setTimeout(() => {
  report.error = "真实桌面验收超时";
  finish(1);
}, 180_000);
async function finish(code) {
  clearTimeout(timeout);
  try {
    await service?.dispose();
  } catch {
    /* 测试失败时仍然保存诊断报告。 */
  }
  if (win && !win.isDestroyed()) win.destroy();
  fs.writeFileSync(
    path.join(dataDir, "result.json"),
    JSON.stringify(report, null, 2),
  );
  app.exit(code);
}
app.whenReady().then(async () => {
  try {
    service = createDesktopCapabilityService({ userDataDir: dataDir });
    await service.initialize();
    if (!service.state().status.runtimeHealthy)
      await service.localInvoke("desktop:install", []);
    if (!service.state().status.runtimeHealthy)
      throw new Error(JSON.stringify(service.state().status));
    await service.localInvoke("desktop:setSettings", [
      { enabled: true, cursorOverlay: false },
    ]);
    report.checks.push("runtime-ready");
    const title = "Buddy Computer Use Check " + process.pid;
    win = new BrowserWindow({
      title,
      width: 720,
      height: 500,
      x: 120,
      y: 120,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const html =
      "<!doctype html><html><head><title>" +
      title +
      "</title></head>" +
      '<body style="font-family:system-ui;padding:40px;background:#f8fafc;color:#172554">' +
      "<h1>Buddy Computer Use Check</h1><p>Isolated native desktop verification</p>" +
      '<label>Test input <input aria-label="Buddy smoke input" id="input" style="font-size:20px;width:260px"></label>' +
      '<p><button aria-label="Buddy smoke button" id="button" style="padding:14px 24px;font-size:18px" onclick="this.dataset.clicks=Number(this.dataset.clicks||0)+1">Test click</button></p></body></html>';
    await win.loadURL(
      "data:text/html;charset=utf-8," + encodeURIComponent(html),
    );
    const call = async (action, extra = {}) => {
      const response = await service.invoke({
        capability: "desktop",
        action,
        args: {
          input: { taskId: "native-smoke", workerId: "smoke" },
          expiresAt: Date.now() + 120_000,
          ...extra,
        },
      });
      if (!response.ok) throw new Error(response.error);
      return response.result;
    };
    let target;
    for (let attempt = 0; attempt < 15 && !target; attempt++) {
      const windows = await call("listWindowDetails");
      target = windows.find((window) => window.title?.includes(title));
      if (!target) await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!target) throw new Error("未找到独立测试窗口");
    const options = { windowId: target.id };
    const execute = async (command, args = [], extraOptions = {}) => {
      const payload = await call("execute", {
        command,
        args,
        options: { ...options, ...extraOptions },
      });
      if (!payload.result?.ok)
        throw new Error(command + " " + payload.result?.text);
      return payload;
    };
    const observed = await execute("snapshot", ["-i", "--compact"]);
    const input = observed.refs?.find((ref) =>
      ref.name?.includes("Buddy smoke input"),
    );
    const button = observed.refs?.find((ref) =>
      ref.name?.includes("Buddy smoke button"),
    );
    report.refs = observed.refs?.map((ref) => ({
      ref: ref.ref,
      role: ref.role,
      name: ref.name,
    }));
    if (!input || !button)
      throw new Error("测试窗口的输入框或按钮没有可访问控件引用");
    report.checks.push("native-snapshot");
    await execute("type", [input.ref, "BUDDY_COMPUTER_USE_OK"]);
    const value = await win.webContents.executeJavaScript(
      "document.getElementById('input').value",
    );
    if (value !== "BUDDY_COMPUTER_USE_OK")
      throw new Error("原生文本输入未生效");
    report.checks.push("native-type");
    await execute("click", [button.ref]);
    const rect = await win.webContents.executeJavaScript(
      "JSON.stringify(document.getElementById('button').getBoundingClientRect().toJSON())",
    );
    const buttonBounds = JSON.parse(rect);
    const content = win.getContentBounds();
    await execute(
      "mouse-click",
      [
        "--xy=" +
          Math.round(content.x + buttonBounds.x + buttonBounds.width / 2) +
          "," +
          Math.round(content.y + buttonBounds.y + buttonBounds.height / 2),
      ],
      { headed: true },
    );
    const clicks = await win.webContents.executeJavaScript(
      "Number(document.getElementById('button').dataset.clicks)",
    );
    if (clicks !== 2)
      throw new Error("语义点击与坐标点击没有均生效，实际次数为 " + clicks);
    report.checks.push("native-semantic-and-visual-click");
    const shot = await call("captureScreenshot", {
      options: { windowId: target.id, grid: true },
    });
    if (!shot.ok || !shot.preparedImage?.gridAnnotated)
      throw new Error("原生截图或坐标网格生成失败");
    fs.writeFileSync(
      path.join(dataDir, "screenshot.png"),
      Buffer.from(shot.dataBase64, "base64"),
    );
    fs.writeFileSync(
      path.join(dataDir, "grid.jpg"),
      Buffer.from(shot.preparedImage.data, "base64"),
    );
    report.checks.push("native-screenshot-and-grid");
    await service.localInvoke("desktop:setSettings", [{ enabled: false }]);
    const denied = await service.invoke({
      capability: "desktop",
      action: "listApps",
    });
    if (denied.ok) throw new Error("关闭控制后仍能执行桌面操作");
    report.checks.push("local-disable");
    report.ok = true;
    await finish(0);
  } catch (error) {
    report.error = error?.stack || String(error);
    await finish(1);
  }
});
