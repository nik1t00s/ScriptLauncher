"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const TYPES = {
  ".py": "python",
  ".pyw": "python",
  ".js": "node",
  ".mjs": "node",
  ".cjs": "node",
  ".ps1": "powershell",
  ".bat": "batch",
  ".cmd": "batch",
  ".exe": "exe",
};
const detectType = (value) =>
  TYPES[path.extname(value).toLowerCase()] || "unknown";
class LibraryStore {
  constructor(directory) {
    this.directory = directory;
    this.file = path.join(directory, "library.json");
  }
  read() {
    fs.mkdirSync(this.directory, { recursive: true });
    if (!fs.existsSync(this.file)) {
      const initial = { scripts: [], repos: [] };
      this.write(initial);
      return initial;
    }
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (!data || !Array.isArray(data.scripts) || !Array.isArray(data.repos))
        throw new Error("Неизвестный формат библиотеки");
      return data;
    } catch (error) {
      throw new Error(
        `Не удалось прочитать библиотеку. Исходный файл сохранён: ${this.file}. ${error.message}`,
      );
    }
  }
  write(data) {
    fs.mkdirSync(this.directory, { recursive: true });
    const temporary = `${this.file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(temporary, this.file);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
  }
}
function scriptFields(input, partial = false) {
  if (!input || typeof input !== "object")
    throw new Error("Некорректные параметры скрипта");
  const result = {};
  for (const key of [
    "name",
    "path",
    "category",
    "args",
    "interpreter",
    "cwd",
    "description",
  ]) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== "string")
        throw new Error(`Поле ${key} должно быть строкой`);
      result[key] = input[key];
    }
  }
  if (input.type !== undefined) {
    if (![...Object.values(TYPES), "unknown"].includes(input.type))
      throw new Error("Неизвестный тип скрипта");
    result.type = input.type;
  }
  if (input.favorite !== undefined) {
    if (typeof input.favorite !== "boolean")
      throw new Error("Некорректное значение избранного");
    result.favorite = input.favorite;
  }
  if (!partial || result.path !== undefined) {
    if (!result.path?.trim() || !path.isAbsolute(result.path))
      throw new Error("Укажите полный путь к файлу");
    result.path = result.path.trim();
  }
  return result;
}
module.exports = { LibraryStore, detectType, scriptFields, TYPES };
