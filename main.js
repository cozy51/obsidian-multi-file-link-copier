"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => MultiFileLinkCopier
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var FORMATS = {
  wiki: "Wiki\u30EA\u30F3\u30AF",
  relative: "\u76F8\u5BFE\u30D1\u30B9",
  absolute: "\u7D76\u5BFE\u30D1\u30B9",
  filename: "\u30D5\u30A1\u30A4\u30EB\u540D"
};
var FORMAT_ORDER = ["wiki", "relative", "absolute", "filename"];
var DEFAULT_SETTINGS = {
  defaultFormat: "wiki",
  showNotice: true,
  confirmRename: true,
  visibleFormats: { wiki: true, relative: true, absolute: true, filename: true }
};
var MENU_SECTION = "multi-file-link-copier";
var WIKI_UNSAFE = /[#^|\[\]]/;
var WIKI_REPLACEMENTS = {
  "[": "(",
  "]": ")",
  "#": "\uFF03",
  "^": "\uFF3E",
  "|": "\uFF5C"
};
function wikiSafeName(name) {
  return name.replace(/[#^|\[\]]/g, (char) => WIKI_REPLACEMENTS[char] ?? "_");
}
function joinPath(folder, name) {
  return folder === "" || folder === "/" ? name : `${folder}/${name}`;
}
function isCopyFormat(value) {
  return FORMAT_ORDER.some((format) => format === value);
}
function readSettings(data) {
  const saved = data;
  const visibleFormats = { ...DEFAULT_SETTINGS.visibleFormats };
  for (const format of FORMAT_ORDER) {
    const visible = saved?.visibleFormats?.[format];
    if (typeof visible === "boolean") visibleFormats[format] = visible;
  }
  return {
    defaultFormat: isCopyFormat(saved?.defaultFormat) ? saved.defaultFormat : DEFAULT_SETTINGS.defaultFormat,
    showNotice: typeof saved?.showNotice === "boolean" ? saved.showNotice : DEFAULT_SETTINGS.showNotice,
    confirmRename: typeof saved?.confirmRename === "boolean" ? saved.confirmRename : DEFAULT_SETTINGS.confirmRename,
    visibleFormats
  };
}
function moveSectionToTop(menu) {
  const sections = menu.sections;
  if (!Array.isArray(sections)) return;
  const index = sections.indexOf(MENU_SECTION);
  if (index === 0) return;
  if (index > 0) sections.splice(index, 1);
  sections.unshift(MENU_SECTION);
}
function addCopyGroup(menu, title, populate) {
  let submenu;
  menu.addItem((item) => {
    item.setSection(MENU_SECTION).setTitle(title).setIcon("copy");
    const internalItem = item;
    try {
      const result = internalItem.setSubmenu?.();
      if (result && typeof result.addItem === "function") submenu = result;
    } catch {
    }
    if (!submenu) item.setDisabled(true).setIsLabel(true);
  });
  if (submenu) {
    populate(submenu);
  } else {
    populate(menu, MENU_SECTION);
  }
}
var MultiFileLinkCopier = class extends import_obsidian.Plugin {
  constructor() {
    super(...arguments);
    this.settings = readSettings(null);
    this.pendingSave = Promise.resolve();
  }
  async onload() {
    this.settings = readSettings(await this.loadData());
    this.registerEvent(
      // Every file context menu is accepted (explorer, tabs, links, Bases, ...):
      // the source strings are not part of the public API, so new views keep working.
      this.app.workspace.on("file-menu", (menu, file) => {
        this.addCopyMenu(menu, [file]);
      })
    );
    this.registerEvent(
      this.app.workspace.on("files-menu", (menu, files) => {
        if (Array.isArray(files)) {
          this.addCopyMenu(menu, files);
        }
      })
    );
    this.addSettingTab(new CopierSettingTab(this));
  }
  updateSettings(changes) {
    const snapshot = { ...this.settings, ...changes };
    this.settings = snapshot;
    this.pendingSave = this.pendingSave.then(() => this.saveData(snapshot)).catch(() => {
      new import_obsidian.Notice("Multi File Link Copier\u306E\u8A2D\u5B9A\u3092\u4FDD\u5B58\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002");
    });
  }
  addCopyMenu(menu, entries) {
    const files = /* @__PURE__ */ new Map();
    for (const file of entries) {
      if (file instanceof import_obsidian.TFolder) continue;
      if (!(file instanceof import_obsidian.TFile) || this.app.vault.getFileByPath(file.path) !== file) return;
      files.set(file.path, { path: file.path, file });
    }
    if (files.size === 0) return;
    const selection = [...files.values()];
    const formats = FORMAT_ORDER.filter((format) => this.settings.visibleFormats[format]);
    if (formats.length === 0) return;
    const preferred = formats.indexOf(this.settings.defaultFormat);
    if (preferred > 0) formats.unshift(...formats.splice(preferred, 1));
    const count = selection.length === 1 ? "" : `\uFF08${selection.length}\u4EF6\uFF09`;
    moveSectionToTop(menu);
    if (formats.length === 1) {
      const [format] = formats;
      menu.addItem((item) => {
        item.setSection(MENU_SECTION).setTitle(`${FORMATS[format]}\u3092\u30B3\u30D4\u30FC${count}`).setIcon("copy").onClick(() => {
          void this.copyFiles(selection, format);
        });
      });
      return;
    }
    const title = selection.length === 1 ? "\u30D5\u30A1\u30A4\u30EB\u3092\u30B3\u30D4\u30FC" : `\u9078\u629E\u30D5\u30A1\u30A4\u30EB\u3092\u30B3\u30D4\u30FC${count}`;
    addCopyGroup(menu, title, (target, section) => {
      for (const format of formats) {
        target.addItem((item) => {
          if (section) item.setSection(section);
          item.setTitle(`${FORMATS[format]}\u3092\u30B3\u30D4\u30FC`).onClick(() => {
            void this.copyFiles(selection, format);
          });
        });
      }
    });
  }
  async copyFiles(selection, format) {
    const { vault } = this.app;
    const isCurrentFile = ({ file, path }) => vault.getFileByPath(path) === file;
    if (!selection.every(isCurrentFile)) {
      new import_obsidian.Notice("\u9078\u629E\u30D5\u30A1\u30A4\u30EB\u304C\u5909\u66F4\u3055\u308C\u307E\u3057\u305F\u3002\u9078\u629E\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002");
      return;
    }
    try {
      if (format === "wiki") {
        const renamed = await this.renameForWiki(selection);
        if (!renamed) return;
        selection = renamed;
      }
      const stats = await Promise.all(selection.map(({ path }) => vault.adapter.stat(path)));
      if (stats.some((stat) => stat?.type !== "file") || !selection.every(isCurrentFile)) {
        new import_obsidian.Notice("\u9078\u629E\u30D5\u30A1\u30A4\u30EB\u304C\u898B\u3064\u304B\u3089\u306A\u3044\u304B\u3001\u30D5\u30A1\u30A4\u30EB\u306E\u7A2E\u985E\u304C\u5909\u308F\u308A\u307E\u3057\u305F\u3002");
        return;
      }
      const lines = this.formatLines(selection, format);
      if (lines.some((line) => /[\r\n]/.test(line))) {
        throw new Error("\u9078\u629E\u30D5\u30A1\u30A4\u30EB\u306E\u30D1\u30B9\u307E\u305F\u306F\u540D\u524D\u306B\u6539\u884C\u304C\u542B\u307E\u308C\u3066\u3044\u307E\u3059\u3002");
      }
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
      } catch {
        throw new Error("\u30AF\u30EA\u30C3\u30D7\u30DC\u30FC\u30C9\u306B\u66F8\u304D\u8FBC\u3081\u307E\u305B\u3093\u3067\u3057\u305F\u3002");
      }
      if (this.settings.showNotice) {
        new import_obsidian.Notice(`${FORMATS[format]}\u3092\u30B3\u30D4\u30FC\u3057\u307E\u3057\u305F\uFF08${selection.length}\u4EF6\uFF09`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "\u539F\u56E0\u3092\u7279\u5B9A\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002";
      new import_obsidian.Notice(`\u30B3\u30D4\u30FC\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\u3002 ${message}`);
    }
  }
  /**
   * Renames files whose names cannot appear in a Wikilink.
   * Returns the updated selection, or null when the user cancelled.
   */
  async renameForWiki(selection) {
    const { vault, fileManager } = this.app;
    const taken = new Set(vault.getAllLoadedFiles().map((entry) => entry.path.toLowerCase()));
    const plans = [];
    for (const { file } of selection) {
      if (!WIKI_UNSAFE.test(file.name) || plans.some((plan) => plan.file === file)) continue;
      const folder = file.parent?.path ?? "";
      const safeBase = wikiSafeName(file.basename);
      const ext = file.extension ? `.${file.extension}` : "";
      let to = joinPath(folder, `${safeBase}${ext}`);
      for (let n = 2; taken.has(to.toLowerCase()); n++) {
        to = joinPath(folder, `${safeBase} ${n}${ext}`);
      }
      taken.add(to.toLowerCase());
      plans.push({ file, from: file.path, to });
    }
    if (plans.length === 0) return selection;
    if (this.settings.confirmRename && !await confirmRenames(this.app, plans)) {
      return null;
    }
    let done = 0;
    for (const plan of plans) {
      if (vault.getFileByPath(plan.from) !== plan.file || vault.getAbstractFileByPath(plan.to)) {
        throw new Error(`\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\uFF08${plan.file.name}\uFF09\u3002\u9078\u629E\u3057\u76F4\u3057\u3066\u304F\u3060\u3055\u3044\u3002`);
      }
      try {
        await fileManager.renameFile(plan.file, plan.to);
      } catch {
        const note = done > 0 ? `${done}\u4EF6\u306F\u5909\u66F4\u6E08\u307F\u3067\u3059\u3002` : "";
        throw new Error(`\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\uFF08${plan.file.name}\uFF09\u3002${note}`);
      }
      done++;
    }
    new import_obsidian.Notice(`Wiki\u30EA\u30F3\u30AF\u3067\u6271\u3048\u308B\u3088\u3046\u306B\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3057\u307E\u3057\u305F\uFF08${done}\u4EF6\uFF09`);
    return selection.map(({ file }) => ({ file, path: file.path }));
  }
  formatLines(selection, format) {
    const { adapter } = this.app.vault;
    switch (format) {
      case "relative":
        return selection.map(({ path }) => path);
      case "absolute":
        if (!(adapter instanceof import_obsidian.FileSystemAdapter)) {
          throw new Error("\u3053\u306EVault\u3067\u306F\u7D76\u5BFE\u30D1\u30B9\u3092\u53D6\u5F97\u3067\u304D\u307E\u305B\u3093\u3002");
        }
        return selection.map(({ path }) => adapter.getFullPath(path));
      case "filename":
        return selection.map(({ file }) => file.name);
      case "wiki":
        return this.wikiLinks(selection);
    }
  }
  wikiLinks(selection) {
    const nameCounts = /* @__PURE__ */ new Map();
    for (const file of this.app.vault.getFiles()) {
      const name = file.name.toLowerCase();
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }
    const { metadataCache } = this.app;
    return selection.map(({ file, path }) => {
      const isMarkdown = file.extension.toLowerCase() === "md";
      const label = isMarkdown ? file.basename : file.name;
      const shortName = label.toLowerCase();
      const shortIsUnique = nameCounts.get(file.name.toLowerCase()) === 1 && !(isMarkdown && shortName.includes(".") && nameCounts.has(shortName));
      if (/[\r\n]/.test(path) || WIKI_UNSAFE.test(file.name)) {
        throw new Error(`Wiki\u30EA\u30F3\u30AF\u3067\u6271\u3048\u306A\u3044\u8A18\u53F7\u304C\u542B\u307E\u308C\u3066\u3044\u307E\u3059\uFF08${file.name}\uFF09\u3002`);
      }
      if (shortIsUnique && label === label.trim() && metadataCache.getFirstLinkpathDest(label, "") === file) {
        return `[[${label}]]`;
      }
      const linkPath = isMarkdown ? path.slice(0, -3) : path;
      const target = linkPath.includes("/") ? linkPath : `/${linkPath}`;
      if (WIKI_UNSAFE.test(target)) {
        throw new Error(`\u30D5\u30A9\u30EB\u30C0\u540D\u306BWiki\u30EA\u30F3\u30AF\u3067\u6271\u3048\u306A\u3044\u8A18\u53F7\u304C\u542B\u307E\u308C\u3066\u3044\u307E\u3059\uFF08${path}\uFF09\u3002`);
      }
      if (target !== target.trim() || metadataCache.getFirstLinkpathDest(target, "") !== file) {
        throw new Error(`Wiki\u30EA\u30F3\u30AF\u306E\u53C2\u7167\u5148\u3092\u7279\u5B9A\u3067\u304D\u307E\u305B\u3093\u3067\u3057\u305F\uFF08${file.name}\uFF09\u3002`);
      }
      return `[[${target}]]`;
    });
  }
};
function confirmRenames(app, plans) {
  return new Promise((resolve) => {
    new RenameConfirmModal(app, plans, resolve).open();
  });
}
var RenameConfirmModal = class extends import_obsidian.Modal {
  constructor(app, plans, resolve) {
    super(app);
    this.plans = plans;
    this.resolve = resolve;
    this.answered = false;
  }
  onOpen() {
    const { contentEl } = this;
    this.titleEl.setText("\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3057\u3066\u30B3\u30D4\u30FC\u3057\u307E\u3059\u304B\uFF1F");
    contentEl.createEl("p", {
      text: "Wiki\u30EA\u30F3\u30AF\u3067\u6271\u3048\u306A\u3044\u8A18\u53F7\uFF08[ ] # ^ |\uFF09\u3092\u542B\u3080\u305F\u3081\u3001\u6B21\u306E\u3088\u3046\u306B\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3057\u3066\u304B\u3089\u30B3\u30D4\u30FC\u3057\u307E\u3059\u3002\u3053\u306E\u30D5\u30A1\u30A4\u30EB\u3078\u306E\u65E2\u5B58\u306E\u30EA\u30F3\u30AF\u306F\u3001Obsidian\u306E\u300C\u5185\u90E8\u30EA\u30F3\u30AF\u3092\u81EA\u52D5\u3067\u66F4\u65B0\u300D\u306E\u8A2D\u5B9A\u306B\u5F93\u3063\u3066\u66F4\u65B0\u3055\u308C\u307E\u3059\u3002"
    });
    const list = contentEl.createEl("ul");
    for (const plan of this.plans) {
      const item = list.createEl("li");
      item.createDiv({ text: plan.file.name });
      item.createDiv({ text: `\u2192 ${plan.to.split("/").pop() ?? plan.to}` });
    }
    new import_obsidian.Setting(contentEl).addButton((button) => button.setButtonText("\u30AD\u30E3\u30F3\u30BB\u30EB").onClick(() => this.answer(false))).addButton((button) => button.setButtonText("\u5909\u66F4\u3057\u3066\u30B3\u30D4\u30FC").setCta().onClick(() => this.answer(true)));
  }
  onClose() {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }
  answer(ok) {
    this.answered = true;
    this.resolve(ok);
    this.close();
  }
};
var CopierSettingTab = class extends import_obsidian.PluginSettingTab {
  constructor(copier) {
    super(copier.app, copier);
    this.copier = copier;
  }
  display() {
    this.containerEl.empty();
    new import_obsidian.Setting(this.containerEl).setName("\u30B3\u30D4\u30FC\u5F62\u5F0F\u306E\u521D\u671F\u5024").setDesc("\u6307\u5B9A\u3057\u305F\u5F62\u5F0F\u304C\u8868\u793A\u3055\u308C\u3066\u3044\u308B\u5834\u5408\u3001\u30B5\u30D6\u30E1\u30CB\u30E5\u30FC\u306E\u5148\u982D\u306B\u8868\u793A\u3057\u307E\u3059\u3002").addDropdown((dropdown) => {
      for (const format of FORMAT_ORDER) dropdown.addOption(format, FORMATS[format]);
      dropdown.setValue(this.copier.settings.defaultFormat).onChange((value) => {
        if (isCopyFormat(value)) this.copier.updateSettings({ defaultFormat: value });
      });
    });
    new import_obsidian.Setting(this.containerEl).setName("\u30B3\u30D4\u30FC\u6210\u529F\u6642\u306E\u901A\u77E5").addToggle((toggle) => {
      toggle.setValue(this.copier.settings.showNotice).onChange((showNotice) => {
        this.copier.updateSettings({ showNotice });
      });
    });
    new import_obsidian.Setting(this.containerEl).setName("\u30D5\u30A1\u30A4\u30EB\u540D\u5909\u66F4\u524D\u306E\u78BA\u8A8D").setDesc("Wiki\u30EA\u30F3\u30AF\u3067\u6271\u3048\u306A\u3044\u8A18\u53F7\uFF08[ ] # ^ |\uFF09\u3092\u542B\u3080\u30D5\u30A1\u30A4\u30EB\u3092Wiki\u30EA\u30F3\u30AF\u3067\u30B3\u30D4\u30FC\u3059\u308B\u3068\u304D\u3001\u30D5\u30A1\u30A4\u30EB\u540D\u3092\u5909\u66F4\u3059\u308B\u524D\u306B\u78BA\u8A8D\u30C0\u30A4\u30A2\u30ED\u30B0\u3092\u8868\u793A\u3057\u307E\u3059\u3002\u30AA\u30D5\u306B\u3059\u308B\u3068\u78BA\u8A8D\u305B\u305A\u306B\u5909\u66F4\u3057\u307E\u3059\u3002").addToggle((toggle) => {
      toggle.setValue(this.copier.settings.confirmRename).onChange((confirmRename) => {
        this.copier.updateSettings({ confirmRename });
      });
    });
    new import_obsidian.Setting(this.containerEl).setName("\u53F3\u30AF\u30EA\u30C3\u30AF\u30E1\u30CB\u30E5\u30FC\u306B\u8868\u793A\u3059\u308B\u9805\u76EE").setHeading();
    for (const format of FORMAT_ORDER) {
      new import_obsidian.Setting(this.containerEl).setName(`${FORMATS[format]}\u3092\u30B3\u30D4\u30FC`).addToggle((toggle) => {
        toggle.setValue(this.copier.settings.visibleFormats[format]).onChange((visible) => {
          this.copier.updateSettings({
            visibleFormats: { ...this.copier.settings.visibleFormats, [format]: visible }
          });
        });
      });
    }
  }
};
