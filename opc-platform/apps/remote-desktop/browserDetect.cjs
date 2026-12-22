const fs = require('node:fs');
const path = require('node:path');

function candidateSpecs(platform, env) {
  if (platform === 'win32') {
    const programFiles = env.ProgramW6432 || env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = env.LOCALAPPDATA || '';
    const withLocal = (subPath) => (localAppData ? [path.join(localAppData, subPath)] : []);
    return [
      {
        id: 'chrome',
        name: 'Google Chrome',
        paths: [
          path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          ...withLocal(path.join('Google', 'Chrome', 'Application', 'chrome.exe')),
        ],
      },
      {
        id: 'edge',
        name: 'Microsoft Edge',
        paths: [
          path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          ...withLocal(path.join('Microsoft', 'Edge', 'Application', 'msedge.exe')),
        ],
      },
      {
        id: 'brave',
        name: 'Brave',
        paths: [
          path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
          path.join(programFilesX86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
          ...withLocal(path.join('BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')),
        ],
      },
    ];
  }
  if (platform === 'darwin') {
    return [
      {
        id: 'chrome',
        name: 'Google Chrome',
        paths: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      },
      {
        id: 'edge',
        name: 'Microsoft Edge',
        paths: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      },
      {
        id: 'brave',
        name: 'Brave',
        paths: ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'],
      },
      {
        id: 'chromium',
        name: 'Chromium',
        paths: ['/Applications/Chromium.app/Contents/MacOS/Chromium'],
      },
    ];
  }
  return [
    {
      id: 'chrome',
      name: 'Google Chrome',
      paths: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'],
    },
    {
      id: 'edge',
      name: 'Microsoft Edge',
      paths: ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'],
    },
    {
      id: 'brave',
      name: 'Brave',
      paths: ['/usr/bin/brave-browser', '/usr/bin/brave'],
    },
    {
      id: 'chromium',
      name: 'Chromium',
      paths: ['/usr/bin/chromium', '/usr/bin/chromium-browser'],
    },
  ];
}

function normalizeKey(executablePath, platform) {
  const normalized = path.normalize(executablePath);
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function detectInstalledBrowsers(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? fs.existsSync;
  const found = [];
  const seen = new Set();
  for (const spec of candidateSpecs(platform, env)) {
    for (const candidate of spec.paths) {
      if (!candidate) continue;
      const key = normalizeKey(candidate, platform);
      if (seen.has(key)) continue;
      try {
        if (!exists(candidate)) continue;
      } catch {
        continue;
      }
      seen.add(key);
      found.push({ id: spec.id, name: spec.name, executablePath: candidate });
      break;
    }
  }
  return found;
}

function resolvePreferredBrowser(detected, customPath, exists = fs.existsSync) {
  const trimmed = typeof customPath === 'string' ? customPath.trim() : '';
  if (trimmed) {
    const matched = detected.find(
      (item) => normalizeKey(item.executablePath, process.platform) === normalizeKey(trimmed, process.platform),
    );
    if (matched) return matched;
    try {
      if (exists(trimmed)) {
        return { id: 'custom', name: path.basename(trimmed) || 'Custom Browser', executablePath: trimmed };
      }
    } catch {
      // 自定义路径不可访问时回退到已探测浏览器。
    }
  }
  return detected[0];
}

module.exports = { detectInstalledBrowsers, resolvePreferredBrowser };
