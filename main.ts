import {
  FileSystemAdapter,
  App,
  Menu,
  MenuItem,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
  TFile,
  TFolder,
} from "obsidian";

const FORMATS = {
  wiki: "Wikiリンク",
  relative: "相対パス",
  absolute: "絶対パス",
  filename: "ファイル名",
} as const;

type CopyFormat = keyof typeof FORMATS;

interface CopierSettings {
  defaultFormat: CopyFormat;
  showNotice: boolean;
  confirmRename: boolean;
  visibleFormats: Record<CopyFormat, boolean>;
}

interface SelectedFile {
  file: TFile;
  path: string;
}

interface PlannedRename {
  file: TFile;
  from: string;
  to: string;
}

const FORMAT_ORDER: CopyFormat[] = ["wiki", "relative", "absolute", "filename"];
const DEFAULT_SETTINGS: CopierSettings = {
  defaultFormat: "wiki",
  showNotice: true,
  confirmRename: true,
  visibleFormats: { wiki: true, relative: true, absolute: true, filename: true },
};
const MENU_SECTION = "multi-file-link-copier";

// Characters that break Wikilink syntax, and the replacement used when renaming.
const WIKI_UNSAFE = /[#^|\[\]]/;
const WIKI_REPLACEMENTS: Record<string, string> = {
  "[": "(",
  "]": ")",
  "#": "＃",
  "^": "＾",
  "|": "｜",
};

function wikiSafeName(name: string): string {
  return name.replace(/[#^|\[\]]/g, (char) => WIKI_REPLACEMENTS[char] ?? "_");
}

function joinPath(folder: string, name: string): string {
  return folder === "" || folder === "/" ? name : `${folder}/${name}`;
}

function isCopyFormat(value: unknown): value is CopyFormat {
  return FORMAT_ORDER.some((format) => format === value);
}

function readSettings(data: unknown): CopierSettings {
  const saved = data as Partial<CopierSettings> | null;
  const visibleFormats = { ...DEFAULT_SETTINGS.visibleFormats };
  for (const format of FORMAT_ORDER) {
    const visible = saved?.visibleFormats?.[format];
    if (typeof visible === "boolean") visibleFormats[format] = visible;
  }

  return {
    defaultFormat: isCopyFormat(saved?.defaultFormat)
      ? saved.defaultFormat
      : DEFAULT_SETTINGS.defaultFormat,
    showNotice: typeof saved?.showNotice === "boolean"
      ? saved.showNotice
      : DEFAULT_SETTINGS.showNotice,
    confirmRename: typeof saved?.confirmRename === "boolean"
      ? saved.confirmRename
      : DEFAULT_SETTINGS.confirmRename,
    visibleFormats,
  };
}

/**
 * Places the plugin's section first in the menu. Obsidian sorts items by the
 * menu's section order and appends unknown sections at the end, so without this
 * the copy items appear at the bottom. The order array is not public API; when
 * it is missing the items keep their default position.
 */
function moveSectionToTop(menu: Menu): void {
  const sections = (menu as Menu & { sections?: unknown }).sections;
  if (!Array.isArray(sections)) return;
  const index = sections.indexOf(MENU_SECTION);
  if (index === 0) return;
  if (index > 0) sections.splice(index, 1);
  sections.unshift(MENU_SECTION);
}

function addCopyGroup(
  menu: Menu,
  title: string,
  populate: (target: Menu, section?: string) => void,
): void {
  let submenu: Menu | undefined;
  menu.addItem((item) => {
    item.setSection(MENU_SECTION).setTitle(title).setIcon("copy");
    // Obsidian's built-in submenu has no public API as of 1.15.1.
    const internalItem = item as MenuItem & { setSubmenu?: () => Menu };
    try {
      const result = internalItem.setSubmenu?.();
      if (result && typeof result.addItem === "function") submenu = result;
    } catch {
      // The copy actions can still be added to the public parent menu.
    }
    if (!submenu) item.setDisabled(true).setIsLabel(true);
  });

  if (submenu) {
    populate(submenu);
  } else {
    populate(menu, MENU_SECTION);
  }
}

export default class MultiFileLinkCopier extends Plugin {
  settings = readSettings(null);
  private pendingSave = Promise.resolve();

  async onload(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    this.registerEvent(
      // Every file context menu is accepted (explorer, tabs, links, Bases, ...):
      // the source strings are not part of the public API, so new views keep working.
      this.app.workspace.on("file-menu", (menu, file) => {
        this.addCopyMenu(menu, [file]);
      }),
    );
    this.registerEvent(
      this.app.workspace.on("files-menu", (menu, files) => {
        if (Array.isArray(files)) {
          this.addCopyMenu(menu, files);
        }
      }),
    );
    this.addSettingTab(new CopierSettingTab(this));
  }

  updateSettings(changes: Partial<CopierSettings>): void {
    const snapshot = { ...this.settings, ...changes };
    this.settings = snapshot;
    this.pendingSave = this.pendingSave
      .then(() => this.saveData(snapshot))
      .catch(() => {
        new Notice("Multi File Link Copierの設定を保存できませんでした。");
      });
  }

  private addCopyMenu(menu: Menu, entries: TAbstractFile[]): void {
    const files = new Map<string, SelectedFile>();
    for (const file of entries) {
      if (file instanceof TFolder) continue;
      if (!(file instanceof TFile) || this.app.vault.getFileByPath(file.path) !== file) return;
      files.set(file.path, { path: file.path, file });
    }
    if (files.size === 0) return;

    const selection = [...files.values()];
    const formats = FORMAT_ORDER.filter((format) => this.settings.visibleFormats[format]);
    if (formats.length === 0) return;

    const preferred = formats.indexOf(this.settings.defaultFormat);
    if (preferred > 0) formats.unshift(...formats.splice(preferred, 1));

    const count = selection.length === 1 ? "" : `（${selection.length}件）`;
    moveSectionToTop(menu);
    if (formats.length === 1) {
      // A single visible format needs no submenu: copy with one click.
      const [format] = formats;
      menu.addItem((item) => {
        item.setSection(MENU_SECTION).setTitle(`${FORMATS[format]}をコピー${count}`)
          .setIcon("copy").onClick(() => {
            void this.copyFiles(selection, format);
          });
      });
      return;
    }

    const title = selection.length === 1
      ? "ファイルをコピー"
      : `選択ファイルをコピー${count}`;
    addCopyGroup(menu, title, (target, section) => {
      for (const format of formats) {
        target.addItem((item) => {
          if (section) item.setSection(section);
          item.setTitle(`${FORMATS[format]}をコピー`).onClick(() => {
            void this.copyFiles(selection, format);
          });
        });
      }
    });
  }

  private async copyFiles(selection: SelectedFile[], format: CopyFormat): Promise<void> {
    const { vault } = this.app;
    const isCurrentFile = ({ file, path }: SelectedFile) => vault.getFileByPath(path) === file;
    if (!selection.every(isCurrentFile)) {
      new Notice("選択ファイルが変更されました。選択し直してください。");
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
        new Notice("選択ファイルが見つからないか、ファイルの種類が変わりました。");
        return;
      }

      const lines = this.formatLines(selection, format);
      if (lines.some((line) => /[\r\n]/.test(line))) {
        throw new Error("選択ファイルのパスまたは名前に改行が含まれています。");
      }

      try {
        await navigator.clipboard.writeText(lines.join("\n"));
      } catch {
        throw new Error("クリップボードに書き込めませんでした。");
      }

      if (this.settings.showNotice) {
        new Notice(`${FORMATS[format]}をコピーしました（${selection.length}件）`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "原因を特定できませんでした。";
      new Notice(`コピーできませんでした。 ${message}`);
    }
  }

  /**
   * Renames files whose names cannot appear in a Wikilink.
   * Returns the updated selection, or null when the user cancelled.
   */
  private async renameForWiki(selection: SelectedFile[]): Promise<SelectedFile[] | null> {
    const { vault, fileManager } = this.app;
    const taken = new Set(vault.getAllLoadedFiles().map((entry) => entry.path.toLowerCase()));
    const plans: PlannedRename[] = [];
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

    if (this.settings.confirmRename && !(await confirmRenames(this.app, plans))) {
      return null;
    }

    let done = 0;
    for (const plan of plans) {
      if (vault.getFileByPath(plan.from) !== plan.file || vault.getAbstractFileByPath(plan.to)) {
        throw new Error(`ファイル名を変更できませんでした（${plan.file.name}）。選択し直してください。`);
      }
      try {
        await fileManager.renameFile(plan.file, plan.to);
      } catch {
        const note = done > 0 ? `${done}件は変更済みです。` : "";
        throw new Error(`ファイル名を変更できませんでした（${plan.file.name}）。${note}`);
      }
      done++;
    }
    new Notice(`Wikiリンクで扱えるようにファイル名を変更しました（${done}件）`);
    return selection.map(({ file }) => ({ file, path: file.path }));
  }

  private formatLines(selection: SelectedFile[], format: CopyFormat): string[] {
    const { adapter } = this.app.vault;
    switch (format) {
      case "relative":
        return selection.map(({ path }) => path);
      case "absolute":
        if (!(adapter instanceof FileSystemAdapter)) {
          throw new Error("このVaultでは絶対パスを取得できません。");
        }
        return selection.map(({ path }) => adapter.getFullPath(path));
      case "filename":
        return selection.map(({ file }) => file.name);
      case "wiki":
        return this.wikiLinks(selection);
    }
  }

  private wikiLinks(selection: SelectedFile[]): string[] {
    const nameCounts = new Map<string, number>();
    for (const file of this.app.vault.getFiles()) {
      const name = file.name.toLowerCase();
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
    }

    const { metadataCache } = this.app;
    return selection.map(({ file, path }) => {
      const isMarkdown = file.extension.toLowerCase() === "md";
      const label = isMarkdown ? file.basename : file.name;
      const shortName = label.toLowerCase();
      const shortIsUnique = nameCounts.get(file.name.toLowerCase()) === 1
        && !(isMarkdown && shortName.includes(".") && nameCounts.has(shortName));

      if (/[\r\n]/.test(path) || WIKI_UNSAFE.test(file.name)) {
        throw new Error(`Wikiリンクで扱えない記号が含まれています（${file.name}）。`);
      }
      if (shortIsUnique && label === label.trim()
        && metadataCache.getFirstLinkpathDest(label, "") === file) {
        return `[[${label}]]`;
      }

      const linkPath = isMarkdown ? path.slice(0, -3) : path;
      // An explicit root path disambiguates a root file from nested namesakes.
      const target = linkPath.includes("/") ? linkPath : `/${linkPath}`;
      if (WIKI_UNSAFE.test(target)) {
        throw new Error(`フォルダ名にWikiリンクで扱えない記号が含まれています（${path}）。`);
      }
      if (target !== target.trim() || metadataCache.getFirstLinkpathDest(target, "") !== file) {
        throw new Error(`Wikiリンクの参照先を特定できませんでした（${file.name}）。`);
      }
      // No alias: the link text is the file name (with folders only when needed).
      return `[[${target}]]`;
    });
  }
}

function confirmRenames(app: App, plans: PlannedRename[]): Promise<boolean> {
  return new Promise((resolve) => {
    new RenameConfirmModal(app, plans, resolve).open();
  });
}

class RenameConfirmModal extends Modal {
  private answered = false;

  constructor(
    app: App,
    private readonly plans: PlannedRename[],
    private readonly resolve: (ok: boolean) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText("ファイル名を変更してコピーしますか？");
    contentEl.createEl("p", {
      text: "Wikiリンクで扱えない記号（[ ] # ^ |）を含むため、次のようにファイル名を変更してからコピーします。"
        + "このファイルへの既存のリンクは、Obsidianの「内部リンクを自動で更新」の設定に従って更新されます。",
    });
    const list = contentEl.createEl("ul");
    for (const plan of this.plans) {
      const item = list.createEl("li");
      item.createDiv({ text: plan.file.name });
      item.createDiv({ text: `→ ${plan.to.split("/").pop() ?? plan.to}` });
    }
    new Setting(contentEl)
      .addButton((button) => button.setButtonText("キャンセル").onClick(() => this.answer(false)))
      .addButton((button) => button.setButtonText("変更してコピー").setCta()
        .onClick(() => this.answer(true)));
  }

  onClose(): void {
    this.contentEl.empty();
    if (!this.answered) this.resolve(false);
  }

  private answer(ok: boolean): void {
    this.answered = true;
    this.resolve(ok);
    this.close();
  }
}

class CopierSettingTab extends PluginSettingTab {
  constructor(private readonly copier: MultiFileLinkCopier) {
    super(copier.app, copier);
  }

  display(): void {
    this.containerEl.empty();

    new Setting(this.containerEl)
      .setName("コピー形式の初期値")
      .setDesc("指定した形式が表示されている場合、サブメニューの先頭に表示します。")
      .addDropdown((dropdown) => {
        for (const format of FORMAT_ORDER) dropdown.addOption(format, FORMATS[format]);
        dropdown.setValue(this.copier.settings.defaultFormat).onChange((value) => {
          if (isCopyFormat(value)) this.copier.updateSettings({ defaultFormat: value });
        });
      });

    new Setting(this.containerEl)
      .setName("コピー成功時の通知")
      .addToggle((toggle) => {
        toggle.setValue(this.copier.settings.showNotice).onChange((showNotice) => {
          this.copier.updateSettings({ showNotice });
        });
      });

    new Setting(this.containerEl)
      .setName("ファイル名変更前の確認")
      .setDesc("Wikiリンクで扱えない記号（[ ] # ^ |）を含むファイルをWikiリンクでコピーするとき、"
        + "ファイル名を変更する前に確認ダイアログを表示します。オフにすると確認せずに変更します。")
      .addToggle((toggle) => {
        toggle.setValue(this.copier.settings.confirmRename).onChange((confirmRename) => {
          this.copier.updateSettings({ confirmRename });
        });
      });

    new Setting(this.containerEl).setName("右クリックメニューに表示する項目").setHeading();
    for (const format of FORMAT_ORDER) {
      new Setting(this.containerEl)
        .setName(`${FORMATS[format]}をコピー`)
        .addToggle((toggle) => {
          toggle.setValue(this.copier.settings.visibleFormats[format]).onChange((visible) => {
            this.copier.updateSettings({
              visibleFormats: { ...this.copier.settings.visibleFormats, [format]: visible },
            });
          });
        });
    }
  }
}
