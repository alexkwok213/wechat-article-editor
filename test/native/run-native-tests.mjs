import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog } from '../../lib/article.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tempDir = mkdtempSync(path.join(os.tmpdir(), 'wx-native-tests-'));

try {
  const catalogFile = path.join(tempDir, 'catalog.json');
  const binary = path.join(tempDir, 'WechatNativeTests');
  writeFileSync(catalogFile, JSON.stringify(catalog), 'utf8');

  const sources = [
    'desktop/AccountSetup.swift',
    'desktop/WechatMarkdownCodec.swift',
    'desktop/PagesTextView.swift',
    'desktop/WebCanvasView.swift',
    'desktop/BackendClient.swift',
    'desktop/NativeDesignSystem.swift',
    'desktop/NativeDialogs.swift',
    'desktop/NativeSidebars.swift',
    'desktop/NativeEditorView.swift',
    'test/native/NativeEditorTests.swift'
  ].map(rel => path.join(root, rel));

  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-parse-as-library',
      '-target', 'arm64-apple-macos14.0',
      ...sources,
      '-framework', 'AppKit',
      '-framework', 'SwiftUI',
      '-framework', 'WebKit',
      '-framework', 'UniformTypeIdentifiers',
      '-o', binary
    ],
    { stdio: 'inherit' }
  );

  execFileSync(binary, [], {
    stdio: 'inherit',
    env: { ...process.env, WX_CATALOG_JSON: catalogFile }
  });
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
