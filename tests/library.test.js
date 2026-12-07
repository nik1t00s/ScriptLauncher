const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LibraryStore, scriptFields } = require("../library");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "launcher-unit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, store: new LibraryStore(dir) };
}
test("corrupt or invalid library remains byte-for-byte intact", (t) => {
  const { store } = fixture(t);
  for (const text of ["broken", "null", '{"scripts":[],"repos":42}']) {
    fs.writeFileSync(store.file, text);
    assert.throws(() => store.read(), /Исходный файл сохранён/);
    assert.equal(fs.readFileSync(store.file, "utf8"), text);
  }
});
test("atomic writes preserve existing entry fields and leave no temporary files", (t) => {
  const { store, dir } = fixture(t);
  const library = { scripts: [{ id: "old", unknownField: 42 }], repos: [] };
  store.write(library);
  assert.deepEqual(store.read(), library);
  assert.deepEqual(fs.readdirSync(dir), ["library.json"]);
});
test("patch cannot overwrite identity or repository ownership", () => {
  assert.deepEqual(
    scriptFields({ id: "replace", repoId: "replace", favorite: true }, true),
    { favorite: true },
  );
  assert.throws(() => scriptFields({ path: "relative.py" }), /полный путь/);
  assert.throws(() => scriptFields({ favorite: "yes" }, true));
});
