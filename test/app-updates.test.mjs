import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {promisify} from 'node:util';

test('Mac update checks select the newest project release by version and distinguish empty and invalid feeds', {skip:process.platform !== 'darwin'}, async () => {
  const source = await readFile(new URL('../desktop/AppUpdates.swift', import.meta.url), 'utf8');
  const task = promisify(execFile)('swift', ['-'], {timeout:30000});
  task.child.stdin.end(source + String.raw`
func newest(_ links: [String]) throws -> String? {
    let entries = links.map { "<entry><link rel='alternate' href='" + $0 + "'/></entry>" }.joined()
    let feed = "<feed xmlns='http://www.w3.org/2005/Atom'>" + entries + "</feed>"
    return try EditorRelease.newest(in: Data(feed.utf8))?.tag
}
let page = EditorRelease.page.absoluteString + "/tag/"
let tags = ["v1.9.9", "v1.11.0-preview.10", "v1.11.0-preview.2", "invalid", "v1.10.1"]
let preview = try newest(tags.map { page + $0 } + ["https://github.com/another/repo/releases/tag/v9.0.0"])
let stable = try newest((tags + ["v1.11.0"]).map { page + $0 })
let empty = try newest([])
let current = AppVersion("1.11.0")!
precondition(preview == "v1.11.0-preview.10" && stable == "v1.11.0" && empty == nil)
precondition(AppVersion("v1.2.1-preview.1")! < current && AppVersion("v1.11.0")! == current)
precondition(current < AppVersion("v1.12.0-preview.1")!)
do {
    _ = try EditorRelease.newest(in: Data("<html/>".utf8))
    fatalError("Accepted an HTML response as an empty release feed")
} catch {}
print("ok")
`);
  const {stdout} = await task;
  assert.equal(stdout.trim(), 'ok');
});
