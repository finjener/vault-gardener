const { Plugin, Notice, PluginSettingTab, Setting } = require("obsidian");
const obsidian = require("obsidian");

// --- UI Components ---

class CodeHighlighterComponent extends obsidian.TextAreaComponent {
  constructor(containerEl) {
    super(containerEl);
    this.inputEl.addClass("tokenized-string-setting-control");
  }

  async initPrism(languageDef) {
    const prism = await obsidian.loadPrism();
    if (languageDef) {
      prism.languages["custom-attachment-location-tokenized-string"] =
        languageDef;
    }
    // Trigger highlight (simplified for now, full Prism integration might need more setup)
    // In a real plugin, we'd attach a syntax highlighter overlay.
    // For now, we'll ensure the textarea has the right font and class.
    // Note: Full Prism.js highlighting in a textarea requires a complex overlay or CodeMirror.
    // CAL uses a simple textarea with Prism for *validation* or a CodeMirror instance?
    // Re-reading CAL analysis: "Custom Prism.js language... Auto-loads Prism... Real-time validation"
    // It seems CAL might just be using Prism to parse and validate, or it's using a CodeMirror editor.
    // Given we are extending TextAreaComponent, we'll stick to basic styling for now unless we switch to CodeMirror.
  }

  setLanguage(lang) {
    // Placeholder for language setting
    return this;
  }
}

class MultipleTextComponent extends obsidian.TextAreaComponent {
  constructor(containerEl) {
    super(containerEl);
    this.inputEl.addClass("multiple-text-setting-control");
  }

  getValue() {
    const value = super.getValue();
    return value
      .split("\n")
      .map((v) => v.trim())
      .filter((v) => v.length > 0);
  }

  setValue(value) {
    if (Array.isArray(value)) {
      super.setValue(value.join("\n"));
    } else {
      super.setValue(value || "");
    }
    return this;
  }
}

class TypedDropdownComponent extends obsidian.DropdownComponent {
  constructor(containerEl) {
    super(containerEl);
    this.optionsMap = new Map(); // Map<Value, Label>
  }

  addOption(value, label) {
    super.addOption(value, label);
    this.optionsMap.set(value, label);
    return this;
  }

  addOptions(options) {
    for (const [value, label] of Object.entries(options)) {
      this.addOption(value, label);
    }
    return this;
  }
}



// --- End UI Components ---

class CollisionModal extends obsidian.Modal {
  constructor(app, file, usageCount, onResult) {
    super(app);
    this.file = file;
    this.usageCount = usageCount;
    this.onResult = onResult;
    this.applyToAll = false;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.createEl("h2", { text: "Attachment Used by Multiple Notes" });
    contentEl.createEl("p", {
      text:
        'The attachment "' +
        this.file.name +
        '" is used by ' +
        this.usageCount +
        " other note(s).",
    });
    contentEl.createEl("p", { text: "What would you like to do?" });

    new obsidian.Setting(contentEl)
      .setName("Should use the same action for other problematic attachments")
      .addToggle((toggle) => {
        toggle.setValue(false).onChange((value) => {
          this.applyToAll = value;
        });
      });

    const buttonContainer = contentEl.createDiv({
      cls: "modal-button-container",
    });

    new obsidian.ButtonComponent(buttonContainer)
      .setButtonText("Move (Update all links)")
      .setCta()
      .onClick(() => {
        this.onResult({ mode: "Move", applyToAll: this.applyToAll });
        this.close();
      });

    new obsidian.ButtonComponent(buttonContainer)
      .setButtonText("Copy (Update current note only)")
      .onClick(() => {
        this.onResult({ mode: "Copy", applyToAll: this.applyToAll });
        this.close();
      });

    new obsidian.ButtonComponent(buttonContainer)
      .setButtonText("Skip")
      .onClick(() => {
        this.onResult({ mode: "Skip", applyToAll: this.applyToAll });
        this.close();
      });

    new obsidian.ButtonComponent(buttonContainer)
      .setButtonText("Cancel")
      .setWarning()
      .onClick(() => {
        this.onResult({ mode: "Cancel", applyToAll: false });
        this.close();
      });
  }

  onClose() {
    const { contentEl } = this;
    contentEl.empty();
  }
}

class TokenHelper {
  constructor(app, plugin) {
    this.app = app;
    this.plugin = plugin;
    this.customTokens = {};
  }

  loadCustomTokens(scriptStr) {
    this.customTokens = {};
    if (!scriptStr) return;

    try {
      const registerCustomToken = (name, func) => {
        this.customTokens[name] = func;
      };
      // Create a function from the string and execute it with registerCustomToken in scope
      const func = new Function("registerCustomToken", scriptStr);
      func(registerCustomToken);
    } catch (e) {
      console.error("Failed to load custom tokens:", e);
      new obsidian.Notice("Failed to load custom tokens: " + e.message);
    }
  }

  format(template, file, note) {
    if (!template) return "";

    // Determine the date source
    // Priority: Note Frontmatter (created/date) -> Note Creation Time -> Current Time
    let dateSource = window.moment();

    if (note) {
      const cache = this.app.metadataCache.getFileCache(note);
      if (cache && cache.frontmatter) {
        if (cache.frontmatter.created) {
          const fmDate = window.moment(cache.frontmatter.created);
          if (fmDate.isValid()) dateSource = fmDate;
        } else if (cache.frontmatter.date) {
          const fmDate = window.moment(cache.frontmatter.date);
          if (fmDate.isValid()) dateSource = fmDate;
        }
      }

      // If no valid frontmatter date, try file creation time
      if (
        dateSource === window.moment() && // check if it's still default
        note.stat &&
        note.stat.ctime
      ) {
        dateSource = window.moment(note.stat.ctime);
      }
    }

    // Randomize milliseconds (0-999) for uniqueness
    // This ensures ${date:SSS} is likely unique even if the base date is the same
    const randomMs = Math.floor(Math.random() * 1000);
    dateSource.millisecond(randomMs);

    // 1. Standard Date Tokens: ${date:FORMAT}
    let result = template.replace(/\$\{date:(.*?)\}/g, (match, format) => {
      return dateSource.format(format);
    });

    // 2. Context for Custom Tokens
    const ctx = {
      noteFileName: note ? note.basename : "",
      noteFilePath: note ? note.path : "",
      fileName: file ? file.name || file.basename : "",
      filePath: file ? file.path : "",
    };

    // 3. Custom Tokens
    for (const [token, func] of Object.entries(this.customTokens)) {
      const regex = new RegExp(`\\$\\{${token}\\}`, "g");
      if (regex.test(result)) {
        try {
          const value = func(ctx);
          result = result.replace(regex, value);
        } catch (e) {
          console.error(`Error in custom token '${token}':`, e);
        }
      }
    }

    // 4. Built-in Fallbacks / Standard Tokens
    if (note) {
      result = result.replace(/\$\{noteFileName\}/g, note.basename);
      result = result.replace(/\$\{noteFilePath\}/g, note.path);
    }
    if (file) {
      result = result.replace(/\$\{fileName\}/g, file.name || file.basename);
      result = result.replace(
        /\$\{generatedAttachmentFileName\}/g,
        file.name || file.basename,
      );
    }

    return result;
  }
}

const SAMPLE_CUSTOM_TOKENS = `
registerCustomToken('slug', (ctx) => {
  var name = ctx.noteFileName || '';
  name = name.replace(/Ğ/g,'G').replace(/ğ/g,'g').replace(/Ü/g,'U').replace(/ü/g,'u').replace(/Ş/g,'S').replace(/ş/g,'s').replace(/İ/g,'I').replace(/ı/g,'i').replace(/Ö/g,'O').replace(/ö/g,'o').replace(/Ç/g,'C').replace(/ç/g,'c');
  const map = {'А':'A','а':'a','Б':'B','б':'b','В':'V','в':'v','Г':'G','г':'g','Д':'D','д':'d','Е':'E','е':'e','Ё':'Yo','ё':'yo','Ж':'Zh','ж':'zh','З':'Z','з':'z','И':'I','и':'i','Й':'Y','й':'y','К':'K','к':'k','Л':'L','л':'l','М':'M','м':'m','Н':'N','н':'n','О':'O','о':'o','П':'P','п':'p','Р':'R','р':'r','С':'S','с':'s','Т':'T','т':'t','У':'U','у':'u','Ф':'F','ф':'f','Х':'Kh','х':'kh','Ц':'Ts','ц':'ts','Ч':'Ch','ч':'ch','Ш':'Sh','ш':'sh','Щ':'Shch','щ':'shch','Ъ':'','ъ':'','Ы':'Y','ы':'y','Ь':'','ь':'','Э':'E','э':'e','Ю':'Yu','ю':'yu','Я':'Ya','я':'ya'};
  name = name.split('').map(c => map[c] !== undefined ? map[c] : c).join('');
  name = name.replace(/ /g,'_').replace(/[^A-Za-z0-9_-]/g,'-');
  // Limit to 192 characters
  if (name.length > 192) {
    name = name.substring(0, 192);
  }
  return name;
});
`;

const DEFAULT_SETTINGS = {

  addAlias: true,
  useFrontmatter: true,
  slugRules: {
    replaceSpaceWith: "_",
    lowercase: false,
  },
  dateTags: {
    useCreationDate: true,
    yearMonth: true,
    yearMonthDay: true,
    monthName: true,
    yearMonthName: true,
    monthDay: true,
    monthNameDay: true,
  },
  dryRun: false,
  excludedFolders: "Templates/",
  attachment: {
    enabled: true,
    folderPath: "./_assets/${slug}_assets",
    fileName: "${slug}-${date:YYYYMMDDHHmmssSSS}",
    autoRenameFiles: true,

    markdownUrlFormat: "", // New setting
    duplicateSeparator: " ",
    reorganize: {
      shouldRenameAttachmentFolder: true,
      shouldRenameAttachmentFiles: true,
      shouldRenameCollectedAttachments: true,
      includePaths: [],
      excludePaths: [],
      excludePathsFromAttachmentCollecting: [],
      treatAsAttachmentExtensions: [".excalidraw.md", "pdf", "mp4", "webm", "mov", "mkv", "ogv", "mp3", "m4a"],
    },
    customTokensStr: SAMPLE_CUSTOM_TOKENS,
  },
  safeFilename: {
    enabled: true,
    replacementChar: "-",
  },
  enableTidy: true,
  enableTimestamp: true,
};

module.exports = class VaultGardenerPlugin extends Plugin {
  visualizeSpaces(text) {
    return text.replaceAll(" ", "\u2423");
  }

  parseVisualizedSpaces(text) {
    return text.replaceAll("\u2423", " ");
  }

  /**
   * Utility sleep function for yielding to the UI thread during long operations.
   * @param {number} ms - Milliseconds to sleep
   * @returns {Promise<void>}
   */
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  getFilesRecursive(folder) {
    let files = [];
    for (const child of folder.children) {
      if (child instanceof obsidian.TFile) {
        files.push(child);
      } else if (child instanceof obsidian.TFolder) {
        files.push(...this.getFilesRecursive(child));
      }
    }
    return files;
  }

  applySafeFilenameRules(name) {
    if (!this.settings.safeFilename.enabled) return name;
    const replacement = this.settings.safeFilename.replacementChar || "";
    // Replace [] # ^ | : * ? " < > with replacement char
    return name.replace(/[\[\]#\^\|:\*\?"<>]/g, replacement);
  }

  /**
   * Tidy note content with standard formatting rules.
   * Runs only if enableTidy is true.
   */
  tidy(content) {
    if (!this.settings.enableTidy) return content;

    // 1. Sanitize YAML (space after colon, remove blank lines in frontmatter)
    content = content.replace(/^---\n([\s\S]*?)\n---/, (match, yaml) => {
      // Add space after colon if missing
      yaml = yaml.replace(/^([a-zA-Z_][a-zA-Z0-9_-]*):([^ \n])/gm, '$1: $2');
      // Remove consecutive blank lines in YAML
      yaml = yaml.replace(/\n{2,}/g, '\n');
      return `---\n${yaml}\n---`;
    });

    // 2. Trim trailing whitespace from each line
    content = content.replace(/[ \t]+$/gm, '');

    // 3. Collapse 3+ blank lines to 1 blank line
    content = content.replace(/\n{3,}/g, '\n\n');

    // 4. Standardize bullets (* -> -)
    content = content.replace(/^(\s*)\* /gm, '$1- ');

    // 5. Fix heading spacing (ensure space after #)
    content = content.replace(/^(#{1,6})([^ #\n])/gm, '$1 $2');

    // 6. YAML Timestamp (add/update created and modified dates)
    if (this.settings.enableTimestamp) {
      const now = window.moment().format();
      content = content.replace(/^---\n([\s\S]*?)\n---/, (match, yaml) => {
        // Add 'created' if missing
        if (!yaml.match(/^created:/m)) {
          yaml = `created: ${now}\n${yaml}`;
        }
        // Update 'modified' or add if missing
        if (yaml.match(/^modified:/m)) {
          yaml = yaml.replace(/^modified:.*$/m, `modified: ${now}`);
        } else {
          yaml = yaml.trimEnd() + `\nmodified: ${now}`;
        }
        return `---\n${yaml}\n---`;
      });
    }

    return content;
  }

  async lintFilename(file) {
    const oldFilename = file.basename;
    const newBasename = this.applySafeFilenameRules(oldFilename);

    if (newBasename !== oldFilename) {
      const path = file.parent ? file.parent.path : "/";
      const parentPath = path === "/" ? "" : path + "/";
      const newFilepath = `${parentPath}${newBasename}.${file.extension}`;
      try {
        await this.app.fileManager.renameFile(file, newFilepath);
        new Notice(`"${oldFilename}" renamed to "${newBasename}"`);
      } catch (error) {
        new Notice(`Unable to rename "${oldFilename}". File may already exist.`);
      }
    }
  }

  matchesPattern(filePath, pattern) {
    // Regex pattern: /pattern/
    if (pattern.startsWith("/") && pattern.endsWith("/")) {
      try {
        const regex = new RegExp(pattern.slice(1, -1));
        return regex.test(filePath);
      } catch (e) {
        console.error(`Invalid regex pattern: ${pattern}`, e);
        return false;
      }
    }
    // Literal string match (contains)
    return filePath.includes(pattern);
  }

  isPathIgnored(filePath) {
    const { includePaths, excludePaths } = this.settings.attachment.reorganize;

    // If includePaths is specified, file MUST match at least one
    if (includePaths && includePaths.length > 0) {
      let matches = false;
      for (let pattern of includePaths) {
        if (this.matchesPattern(filePath, pattern)) {
          matches = true;
          break;
        }
      }
      if (!matches) return true; // Doesn't match include -> ignore
    }

    // Check excludePaths
    if (excludePaths && excludePaths.length > 0) {
      for (let pattern of excludePaths) {
        if (this.matchesPattern(filePath, pattern)) {
          return true; // Matches exclude -> ignore
        }
      }
    }

    return false; // Not ignored
  }

  transliterate(n) {
    if (!n) return "";
    n = n
      .replace(/Ğ/g, "G")
      .replace(/ğ/g, "g")
      .replace(/Ü/g, "U")
      .replace(/ü/g, "u")
      .replace(/Ş/g, "S")
      .replace(/ş/g, "s")
      .replace(/İ/g, "I")
      .replace(/ı/g, "i")
      .replace(/Ö/g, "O")
      .replace(/ö/g, "o")
      .replace(/Ç/g, "C")
      .replace(/ç/g, "c");
    const map = {
      А: "A",
      а: "a",
      Б: "B",
      б: "b",
      В: "V",
      в: "v",
      Г: "G",
      г: "g",
      Д: "D",
      д: "d",
      Е: "E",
      е: "e",
      Ё: "Yo",
      ё: "yo",
      Ж: "Zh",
      ж: "zh",
      З: "Z",
      з: "z",
      И: "I",
      и: "i",
      Й: "Y",
      й: "y",
      К: "K",
      к: "k",
      Л: "L",
      л: "l",
      М: "M",
      м: "m",
      Н: "N",
      н: "n",
      О: "O",
      о: "o",
      П: "P",
      п: "p",
      Р: "R",
      р: "r",
      С: "S",
      с: "s",
      Т: "T",
      т: "t",
      У: "U",
      у: "u",
      Ф: "F",
      ф: "f",
      Х: "Kh",
      х: "kh",
      Ц: "Ts",
      ц: "ts",
      Ч: "Ch",
      ч: "ch",
      Ш: "Sh",
      ш: "sh",
      Щ: "Shch",
      щ: "shch",
      Ъ: "",
      ъ: "",
      Ы: "Y",
      ы: "y",
      Ь: "",
      ь: "",
      Э: "E",
      э: "e",
      Ю: "Yu",
      ю: "yu",
      Я: "Ya",
      я: "ya",
    };
    return n
      .split("")
      .map((c) => (map[c] !== undefined ? map[c] : c))
      .join("");
  }

  slugify(n) {
    let s = this.transliterate(n);
    // Match Custom Attachment Location logic:
    // 1. Replace spaces with underscores
    s = s.replace(/ /g, "_");
    // 2. Replace non-alphanumeric (except _ and -) with -
    s = s.replace(/[^A-Za-z0-9_-]+/g, "-");
    // 3. Collapse dashes (optional but good practice, CAL might not do this but it's safe)
    s = s.replace(/-+/g, "-");
    // 4. Trim leading/trailing dashes
    s = s.replace(/^-|-$/g, "");

    // 5. Limit to 192 characters
    if (s.length > 192) {
      s = s.substring(0, 192);
      // Ensure we didn't cut in the middle of a dash or leave a trailing dash
      s = s.replace(/-$/, "");
    }

    // NOTE: CAL script does NOT lowercase, so we remove toLowerCase()
    // s = s.toLowerCase();

    return s;
  }

  /**
   * Convert a PNG file to JPEG format using Canvas API.
   * @param {TFile} file - The PNG file to convert
   * @param {number} quality - JPEG quality from 0 to 1 (default: 0.8)
   * @returns {Promise<{arrayBuffer: ArrayBuffer, extension: string} | null>} - JPEG data or null if conversion fails
   */
  async convertPngToJpeg(file, quality = 0.8) {
    try {
      // Read the PNG file as ArrayBuffer
      const arrayBuffer = await this.app.vault.readBinary(file);

      // Create a blob from the array buffer
      const blob = new Blob([arrayBuffer], { type: 'image/png' });
      const url = URL.createObjectURL(blob);

      // Load image into an HTMLImageElement
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = url;
      });

      // Create canvas with image dimensions
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;

      // Draw image onto canvas with white background (JPEG doesn't support transparency)
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);

      // Convert to JPEG
      const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);

      // Clean up object URL
      URL.revokeObjectURL(url);

      // Convert data URL to ArrayBuffer
      const base64 = jpegDataUrl.split(',')[1];
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }

      console.log(`Converted PNG to JPEG: ${file.name} (${arrayBuffer.byteLength} bytes -> ${bytes.buffer.byteLength} bytes)`);

      return {
        arrayBuffer: bytes.buffer,
        extension: 'jpg'
      };
    } catch (e) {
      console.error('PNG to JPEG conversion failed:', e);
      return null;
    }
  }

  async onload() {
    try {
      console.log("Vault Gardener loading...");
      await this.loadSettings();

      this.tokenHelper = new TokenHelper(this.app, this);
      this.tokenHelper.loadCustomTokens(
        this.settings.attachment.customTokensStr,
      );

      this.addSettingTab(new VaultGardenerSettingTab(this.app, this));

      // Add ribbon icon to trigger generateTagsForNote for the active file
      this.addRibbonIcon("tag", "Auto-tag active note", async () => {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
          new Notice("No active file");
          return;
        }
        await this.generateTagsForNote(file, true);
      });

      // Add ribbon icon for Reorganize Attachments
      this.addRibbonIcon("folder-sync", "Reorganize attachments for active note", async () => {
        const file = this.app.workspace.getActiveFile();
        if (!file) {
          new Notice("No active file");
          return;
        }
        await this.reorganizeAttachmentsForNote(file);
      });

      // Add ribbon icon for Sweep Orphans (Active Note)
      this.addRibbonIcon("trash", "Sweep orphan attachments for active note", async () => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") {
          new Notice("No active markdown note");
          return;
        }
        const moved = await this.sweepOrphansForNote(file);
        if (moved > 0) {
          new Notice(`Moved ${moved} orphan attachment${moved !== 1 ? "s" : ""} to .trash/`);
        } else {
          new Notice("No orphan attachments found for this note");
        }
      });

      // Command: Auto-tag ALL notes (Moved from Ribbon)
      this.addCommand({
        id: "vault-gardener-generate-all",
        name: "Auto-tag ALL notes",
        callback: async () => {
          const files = this.app.vault.getMarkdownFiles();
          if (!files || files.length === 0) {
            new Notice("No markdown files found");
            return;
          }

          const confirm = window.confirm(
            `Are you sure you want to regenerate tags for all ${files.length} notes ? This might take a while.`,
          );
          if (!confirm) return;

          new Notice(`Starting bulk auto - tag for ${files.length} notes...`);
          let updatedCount = 0;
          const BATCH_SIZE = 50;

          for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);

            // Process batch
            for (const file of batch) {
              try {
                const result = await this.generateTagsForNote(file, false); // silent mode
                if (result.updated) updatedCount++;
              } catch (e) {
                console.error(`Failed to auto - tag ${file.path}: `, e);
              }
            }

            // Show progress every batch
            new Notice(
              `Processed ${Math.min(i + BATCH_SIZE, files.length)}/${files.length} notes...`,
              1000,
            );

            // Yield to UI
            await this.sleep(10);
          }

          new Notice(`Bulk auto-tag complete. Updated ${updatedCount} notes.`);
        }
      });

      // Helper function to generate tags and aliases for a note
      this.generateTagsForNote = async (file, showNotice = true) => {
        try {
          // Read file content to find title
          const content = await this.app.vault.read(file);
          const lines = content.split("\n");
          let title = "";
          let fmStart = -1;
          let fmEnd = -1;

          // ... (existing title extraction logic) ...
          for (let i = 0; i < lines.length; i++) {
            if (i === 0 && lines[i].trim() === "---") {
              fmStart = 0;
              for (let j = 1; j < lines.length; j++) {
                if (lines[j].trim() === "---") {
                  fmEnd = j;
                  break;
                }
              }
              continue;
            }
            if (fmStart === -1 || i > fmEnd) {
              // Only look for title outside of frontmatter
              const m = lines[i].match(/^#\s+(.+)$/);
              if (m) {
                title = m[1].trim();
                break;
              }
            }
          }

          if (!title) title = file.basename;

          const stopWords = new Set([
            // English
            "the", "a", "an", "of", "in", "on", "at", "to", "for", "with", "by", "from", "up", "and", "or", "but", "so", "nor", "yet", "is", "are", "was", "were", "be", "been", "being", "has", "have", "had", "do", "does", "did", "can", "could", "shall", "should", "will", "would", "may", "might", "must", "my", "your", "his", "her", "its", "our", "their", "it", "this", "that", "these", "those", "if", "then", "else", "when", "where", "why", "how", "all", "any", "both", "each", "few", "more", "most", "other", "some", "such", "no", "not", "only", "own", "same", "than", "too", "very", "about", "into", "over", "under", "again", "further", "once", "here", "there",
            // Turkish
            "ve", "veya", "ile", "bir", "bu", "şu", "o", "ama", "fakat", "lakin", "çünkü", "için", "gibi", "kadar", "olan", "olarak", "ise", "de", "da", "ki", "mi", "mı", "mu", "mü", "ne", "nasıl", "neden", "niçin", "kim", "hangi", "şey", "daha", "en", "çok", "az", "tüm", "bütün", "her", "hiç", "yok", "var", "olan",
            // Russian
            "и", "в", "во", "не", "что", "он", "на", "я", "с", "со", "как", "а", "то", "все", "она", "так", "его", "но", "да", "ты", "к", "у", "же", "вы", "за", "бы", "по", "только", "ее", "мне", "было", "вот", "от", "меня", "еще", "нет", "о", "из", "ему", "теперь", "когда", "даже", "ну", "вдруг", "ли", "если", "уже", "или", "ни", "быть", "был", "него", "до", "вас", "нибудь", "опять", "уж", "вам", "ведь", "там", "потом", "себя", "ничего", "ей", "может", "они", "тут", "где", "есть", "надо", "ней", "для", "мы", "тебя", "их", "чем", "была", "сам", "чтоб", "без", "будет", "сразу", "как", "также",
            // Spanish
            "el", "la", "los", "las", "un", "una", "unos", "unas", "al", "del", "lo", "los", "las", "y", "o", "u", "e", "de", "a", "en", "con", "por", "para", "sin", "sobre", "entre", "tras", "ante", "bajo", "cabe", "contra", "desde", "hacia", "hasta", "según", "so", "que", "qué", "quien", "quién", "cual", "cuál", "cuando", "cuándo", "donde", "dónde", "como", "cómo", "es", "son", "fue", "fueron", "ser", "estar",
            // German
            "der", "die", "das", "dem", "den", "des", "ein", "eine", "einer", "eines", "einem", "einen", "und", "oder", "aber", "sondern", "denn", "als", "wie", "zu", "in", "im", "am", "an", "auf", "aus", "bei", "mit", "nach", "von", "vor", "über", "unter", "für", "gegen", "ohne", "um", "durch", "ist", "sind", "war", "waren", "sein", "haben", "hat", "hatte", "wird", "werden", "nicht", "nichts", "kein", "keine", "doch", "ja", "nein", "dass", "wenn", "weil", "ob", "wo", "wer", "was", "wie", "warum"
          ]);

          let tags = [];

          if (title) {
            tags = title.toLowerCase()
              // Remove possessives ('s) in English
              .replace(/'s\b/g, "")
              // Replace all non-alphanumeric characters (preserving Unicode for TR/RU/ES/DE) with space
              // \p{L} matches any unicode letter, \p{N} matches any unicode number
              .replace(/[^\p{L}\p{N}]+/gu, " ")
              .split(/\s+/)
              .filter(token => {
                // Slugify first to normalize (remove accents if user settings force it, though slugify usually keeps ascii)
                // Actually better to verify token against StopWords BEFORE slugifying if stop words are native
                // But wait, slugify transforms "İstanbul" -> "istanbul". 
                // Our stop words are lowercase native.
                // So we check against stopWords using the raw token.
                return !stopWords.has(token);
              })
              .map(w => this.slugify(w))
              .filter(t => t && t.length > 2); // Ignore short 1-2 char junk
          }
          tags = [...new Set(tags)];

          // Add date-based tags
          // Priority: Frontmatter > File Creation Date (if enabled) > Current Date
          let dateSource;

          // Check frontmatter for explicit date
          let frontmatterDate = null;
          await this.app.fileManager.processFrontMatter(file, (fm) => {
            if (fm.created) frontmatterDate = fm.created;
            else if (fm.date) frontmatterDate = fm.date;
            else if (fm.creation_date) frontmatterDate = fm.creation_date;
          });

          if (frontmatterDate) {
            // Parse frontmatter date
            const parsed = new Date(frontmatterDate);
            if (!isNaN(parsed.getTime())) {
              dateSource = parsed;
            }
          }

          // Fallback if no valid frontmatter date
          if (!dateSource) {
            dateSource = this.settings.dateTags.useCreationDate
              ? new Date(file.stat.ctime)
              : new Date();
          }

          const year = dateSource.getFullYear();
          const month = String(dateSource.getMonth() + 1).padStart(2, "0");
          const day = String(dateSource.getDate()).padStart(2, "0");
          const monthNames = [
            "january",
            "february",
            "march",
            "april",
            "may",
            "june",
            "july",
            "august",
            "september",
            "october",
            "november",
            "december",
          ];
          const monthName = monthNames[dateSource.getMonth()];

          const dateTags = [];
          if (this.settings.dateTags.yearMonth)
            dateTags.push(`${year}-${month}`);
          if (this.settings.dateTags.yearMonthDay)
            dateTags.push(`${year}-${month}-${day}`);
          if (this.settings.dateTags.monthName) dateTags.push(monthName);
          if (this.settings.dateTags.yearMonthName)
            dateTags.push(`${year}-${monthName}`);
          if (this.settings.dateTags.monthDay) dateTags.push(`${month}-${day}`);
          if (this.settings.dateTags.monthNameDay)
            dateTags.push(`${monthName}-${day}`);

          tags = [...tags, ...dateTags];
          tags = [...new Set(tags)]; // Remove duplicates

          await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
            frontmatter.title = frontmatter.title ?? file.basename;

            // Smart tag management
            if (tags.length > 0) {
              const existingTags = Array.isArray(frontmatter.tags)
                ? frontmatter.tags.slice()
                : frontmatter.tags
                  ? [frontmatter.tags]
                  : [];

              // Define what constitutes a "date tag" based on ALL possible formats we support
              // This ensures we clean up old date tags even if we change settings
              const isDateTag = (t) => {
                return (
                  t.match(/^\d{4}$/) || // year (REMOVED but still checked for cleanup)
                  t.match(/^\d{4}-\d{2}$/) || // year-month
                  t.match(/^\d{4}-\d{2}-\d{2}$/) || // year-month-day
                  t.match(
                    /^(january|february|march|april|may|june|july|august|september|october|november|december)$/,
                  ) || // monthname
                  t.match(/^\d{2}$/) || // month number (REMOVED but still checked for cleanup)
                  t.match(
                    /^\d{4}-(january|february|march|april|may|june|july|august|september|october|november|december)$/,
                  ) || // year-monthname
                  t.match(/^\d{2}-\d{2}$/) || // month-day
                  t.match(
                    /^(january|february|march|april|may|june|july|august|september|october|november|december)-\d{2}$/,
                  )
                ); // monthname-day
              };

              const currentContentTags = tags.filter((tag) => !isDateTag(tag));
              const currentDateTags = tags.filter((tag) => isDateTag(tag));

              const preservedTags = existingTags.filter((existingTag) => {
                if (
                  isDateTag(existingTag) &&
                  !currentDateTags.includes(existingTag)
                ) {
                  // It's a date tag, but not one of the ones we WANT to be there right now.
                  // This means it's either an old date (if using ctime) or a format we disabled (like #YYYY or #MM).
                  return false;
                }
                return true;
              });

              const mergedTags = [...preservedTags, ...tags];
              frontmatter.tags = [...new Set(mergedTags)];
            }

            if (this.settings.addAlias) {
              // Replace aliases with the current title (as per user request)
              if (title) {
                frontmatter.aliases = [title];
              }
            }
          });

          if (showNotice) new Notice("Tags & aliases updated");
          return { updated: true, title, tags };
        } catch (e) {
          console.error("generateTagsForNote failed:", e);
          if (showNotice) new Notice("AutoTagger failed: " + e.message);
          return { updated: false, error: e.message };
        }
      };

      this.addCommand({
        id: "vault-gardener-generate-for-active-file",
        name: "Auto-generate tags and aliases for active note",
        callback: async () => {
          const file = this.app.workspace.getActiveFile();
          if (!file) {
            new Notice("No active file");
            return;
          }

          await this.generateTagsForNote(file, true);
        },
      });

      // one-shot sweep: detect all orphan attachments and move to .trash/
      this.addCommand({
        id: "vault-gardener-sweep-orphans-to-trash",
        name: "Vault Gardener: Sweep orphan attachments to .trash/ (ALL notes)",
        callback: async () => {
          await this.sweepOrphans();
        },
      });

      // Helper for sweeping orphans (extracted for reuse)
      this.sweepOrphans = async () => {
        try {
          const isDryRun = this.settings.dryRun;
          const excludedFolders = this.settings.excludedFolders
            .split(",")
            .map((s) => s.trim())
            .filter((s) => s.length > 0);

          console.log(
            `Starting optimized orphan sweep... (Dry Run: ${isDryRun})`,
          );
          console.log(`Excluded folders: ${excludedFolders.join(", ")}`);

          // 1. Build a Set of ALL referenced files from the metadata cache
          const allLinks = new Set();
          const resolvedLinks = this.app.metadataCache.resolvedLinks;
          let processedLinksCount = 0;

          for (const sourcePath in resolvedLinks) {
            const links = resolvedLinks[sourcePath];
            for (const targetPath in links) {
              allLinks.add(targetPath);
            }
            // Yield every 1000 files to prevent UI freeze
            processedLinksCount++;
            if (processedLinksCount % 1000 === 0) await this.sleep(5);
          }

          // Get all files ONCE and reuse for filtering
          const allFiles = this.app.vault.getFiles();

          // Canvas Protection: Scan .canvas files for images (parallelized)
          const canvasFiles = allFiles.filter((f) => f.extension === "canvas");
          if (canvasFiles.length > 0) {
            console.log(
              `Scanning ${canvasFiles.length} canvas files for linked assets...`,
            );

            // Process canvas files in parallel batches for better performance
            const CANVAS_BATCH_SIZE = 10;
            for (let i = 0; i < canvasFiles.length; i += CANVAS_BATCH_SIZE) {
              const batch = canvasFiles.slice(i, i + CANVAS_BATCH_SIZE);

              // Process batch in parallel
              const results = await Promise.allSettled(
                batch.map(async (canvasFile) => {
                  try {
                    const content = await this.app.vault.read(canvasFile);
                    const data = JSON.parse(content);
                    const linkedFiles = [];
                    if (data.nodes && Array.isArray(data.nodes)) {
                      for (const node of data.nodes) {
                        if (node.type === "file" && node.file) {
                          linkedFiles.push(node.file);
                        }
                      }
                    }
                    return linkedFiles;
                  } catch (e) {
                    console.error(
                      `Failed to parse canvas file ${canvasFile.path}:`,
                      e,
                    );
                    return [];
                  }
                })
              );

              // Add results to allLinks
              for (const result of results) {
                if (result.status === "fulfilled") {
                  for (const filePath of result.value) {
                    allLinks.add(filePath);
                  }
                }
              }

              // Yield to UI after each batch
              await this.sleep(5);
            }
          }

          // Helper for glob matching
          const isExcluded = (path) => {
            for (const pattern of excludedFolders) {
              let regexStr = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
              regexStr = regexStr.replace(/\*/g, ".*");
              const regex = new RegExp(`^${regexStr}`);
              if (regex.test(path)) return true;
            }
            return false;
          };

          // Filter attachments: must be in _assets/ AND not in an excluded folder
          const attachmentFiles = allFiles.filter((f) => {
            if (!f.path.includes("_assets/")) return false;
            if (isExcluded(f.path)) return false;
            if (this.isPathIgnored(f.path)) return false;
            return true;
          });

          console.log(
            `Found ${attachmentFiles.length} candidate files in _assets folders`,
          );
          console.log(`Found ${allLinks.size} unique linked files in vault`);

          const orphans = [];

          for (const af of attachmentFiles) {
            if (!allLinks.has(af.path)) {
              orphans.push(af);
            }
          }

          console.log(`Total orphans found: ${orphans.length}`);

          if (orphans.length === 0) {
            new Notice("No orphan attachments found");
            return;
          }

          if (isDryRun) {
            const ts = new Date().toISOString().replace(/[:.]/g, "-");
            const logPath = `.trash/Dry Run Orphan Log ${ts}.md`;
            const logLines = [
              `# Dry Run Orphan Log ${ts}`,
              `Found ${orphans.length} orphans (NOT MOVED):`,
              "",
              ...orphans.map((f) => `- ${f.path}`),
            ];
            await this.app.vault.create(logPath, logLines.join("\n"));
            new Notice(
              `Dry Run: Found ${orphans.length} orphans. See log: ${logPath}`,
            );
            return;
          }

          // ensure .trash exists
          const trashFolder = ".trash";
          try {
            if (!this.app.vault.getAbstractFileByPath(trashFolder)) {
              await this.app.vault.createFolder(trashFolder);
            }
          } catch (e) {
            console.log("Note about trash folder:", e.message);
          }

          // move orphans
          let orphansFound = 0;
          const affectedFolders = new Set();
          const BATCH_SIZE = 50;

          for (let i = 0; i < orphans.length; i += BATCH_SIZE) {
            const batch = orphans.slice(i, i + BATCH_SIZE);

            for (const file of batch) {
              const trashPath = `.trash/${file.name}`;
              let finalTrashPath = trashPath;

              // Handle name collisions in trash
              if (await this.app.vault.adapter.exists(finalTrashPath)) {
                const timestamp = new Date()
                  .toISOString()
                  .replace(/[:.]/g, "-");
                finalTrashPath = `.trash/${file.basename}_${timestamp}.${file.extension}`;
              }

              // Track parent folder before moving
              if (file.parent) {
                affectedFolders.add(file.parent);
              }

              try {
                await this.app.fileManager.trashFile(file);
                orphansFound++;
              } catch (e) {
                console.error(`Failed to trash orphan ${file.path}:`, e);
              }
            }

            // Yield after each batch
            await this.sleep(10);
            new Notice(`Sweeping orphans... ${Math.min(i + BATCH_SIZE, orphans.length)}/${orphans.length}`, 1000);
          }

          // Cleanup Empty Folders (Hardcoded to Delete)
          const behavior = "Delete";

          if (behavior === "Delete") {
            for (const folder of affectedFolders) {
              // Check if folder is empty
              if (folder.children.length === 0) {
                try {
                  await this.app.vault.delete(folder);
                  console.log(`Deleted empty folder: ${folder.path}`);
                } catch (e) {
                  console.error(`Failed to delete empty folder ${folder.path}:`, e);
                }
              }
            }
          }

          new Notice(
            `Swept ${orphansFound} orphan attachments to .trash/`,
          );

          // Memory cleanup hint for large vaults
          allLinks.clear();
          affectedFolders.clear();
        } catch (e) {
          console.error("Orphan sweep failed:", e);
          new Notice("Orphan sweep failed: " + e.message);
        }
      };

      // Helper function to sweep orphans for a specific note
      this.sweepOrphansForNote = async (file) => {
        try {
          if (!file || !file.extension || file.extension !== "md") return 0;

          const content = await this.app.vault.read(file);

          // Derive slug (title or filename)
          const titleMatch = content
            .split("\n")
            .find((l) => l.match(/^#\s+(.+)$/));
          const title = titleMatch
            ? titleMatch.replace(/^#\s+/, "").trim()
            : file.basename;
          const slug = this.slugify(title);

          const folderPath = file.path.includes("/")
            ? file.path.substring(0, file.path.lastIndexOf("/"))
            : "";
          const assetsFolderPrefix = folderPath
            ? `${folderPath}/${slug}_assets/`
            : `${slug}_assets/`;

          const assetsFolderPath = assetsFolderPrefix.endsWith("/")
            ? assetsFolderPrefix.slice(0, -1)
            : assetsFolderPrefix;
          const assetsFolder =
            this.app.vault.getAbstractFileByPath(assetsFolderPath);
          let candidates = [];

          if (assetsFolder instanceof obsidian.TFolder) {
            candidates = this.getFilesRecursive(assetsFolder);
          }

          const cache = this.app.metadataCache.getFileCache(file);
          const orphans = candidates.filter((f) => {
            const name = f.name;

            // Check for raw string inclusion (basic links)
            const inContent = content.includes(name);

            // Check for metadata links (robust)
            let inLinks = false;
            if (cache) {
              if (cache.embeds) {
                inLinks =
                  inLinks || cache.embeds.some((e) => e.link.endsWith(name));
              }
              if (cache.links) {
                inLinks =
                  inLinks || cache.links.some((e) => e.link.endsWith(name));
              }
            }

            return !(inContent || inLinks);
          });

          if (orphans.length === 0) return 0;

          // Ensure .trash exists
          const trashFolder = ".trash";
          if (!this.app.vault.getAbstractFileByPath(trashFolder)) {
            try {
              await this.app.vault.createFolder(trashFolder);
            } catch { }
          }

          let moved = 0;
          for (const f of orphans) {
            const base = f.path.split("/").pop();
            let targetPath = `${trashFolder}/${base}`;
            let suffix = 1;
            while (this.app.vault.getAbstractFileByPath(targetPath)) {
              targetPath = `${trashFolder}/${base}.${suffix}`;
              suffix++;
            }
            try {
              await this.app.vault.rename(f, targetPath);
              moved++;
            } catch (e) {
              console.error("Failed to move file", f.path, e);
            }
          }
          return moved;
        } catch (e) {
          console.error("Auto-sweep error:", e);
          return 0;
        }
      };

      // command: sweep orphan attachments for current note to .trash/
      this.addCommand({
        id: "vault-gardener-sweep-orphans-for-current-note",
        name: "Vault Gardener: Sweep orphan attachments for current note to .trash/",
        callback: async () => {
          const file = this.app.workspace.getActiveFile();
          if (!file || file.extension !== "md") {
            new Notice("No active markdown note");
            return;
          }

          const moved = await this.sweepOrphansForNote(file);
          if (moved > 0) {
            new Notice(
              `Moved ${moved} orphan attachment${moved !== 1 ? "s" : ""} for this note to .trash/`,
            );
          } else {
            new Notice("No orphan attachments for this note");
          }
        },
      });

      // Helper function to fix/rename asset folder for a note
      this.fixAssetFolderForNote = async (file) => {
        try {
          if (!file || !file.extension || file.extension !== "md")
            return { renamed: false, message: "Not a markdown file" };

          const content = await this.app.vault.read(file);

          // Get current expected folder name
          const titleMatch = content
            .split("\n")
            .find((l) => l.match(/^#\s+(.+)$/));
          const title = titleMatch
            ? titleMatch.replace(/^#\s+/, "").trim()
            : file.basename;
          const currentSlug = this.slugify(title);

          const folderPath = file.path.includes("/")
            ? file.path.substring(0, file.path.lastIndexOf("/"))
            : "";
          const expectedFolderName = `${currentSlug}_assets`;
          const expectedFolderPath = folderPath
            ? `${folderPath}/${expectedFolderName}`
            : expectedFolderName;

          // Check if expected folder already exists
          if (this.app.vault.getAbstractFileByPath(expectedFolderPath)) {
            return {
              renamed: false,
              message: "Asset folder already correctly named",
            };
          }

          // Look for old asset folders that might need renaming
          const parentFolder = file.parent;
          if (!parentFolder) return { renamed: false, message: "Parent folder not found" };

          const potentialOldFolders = parentFolder.children.filter((child) => {
            return (
              child instanceof obsidian.TFolder &&
              child.name.endsWith("_assets") &&
              child.path !== expectedFolderPath
            );
          });

          if (potentialOldFolders.length === 0) {
            return {
              renamed: false,
              message: "No old asset folders found to rename",
            };
          }

          // Try to find the most likely old folder (contains files referenced in the note)
          let oldFolder = null;
          for (const folder of potentialOldFolders) {
            const filesInFolder = this.getFilesRecursive(folder);
            const referencedFiles = filesInFolder.filter((f) =>
              content.includes(f.name),
            );
            if (referencedFiles.length > 0) {
              oldFolder = folder;
              break;
            }
          }

          // If no folder has referenced files, use the first one
          if (!oldFolder && potentialOldFolders.length > 0) {
            oldFolder = potentialOldFolders[0];
          }

          if (!oldFolder) {
            return { renamed: false, message: "No suitable old folder found" };
          }

          // Rename the folder
          try {
            // Use fileManager.renameFile to automatically update links in other notes
            await this.app.fileManager.renameFile(
              oldFolder,
              expectedFolderPath,
            );

            // Update references in the note content (just in case fileManager missed relative paths or specific formats)
            // Note: fileManager.renameFile handles [[links]], but might not handle ./relative/paths perfectly in all cases.
            // However, for standard Obsidian links, it's the best way.
            // We still do a manual check/replace for the current note's relative paths if needed,
            // but usually fileManager takes care of it.

            // Let's keep the manual content update for safety on the *current* note's relative paths
            // since we know exactly what we are looking for (./old_assets/).
            const oldFolderName = oldFolder.name;
            const newContent = content
              .replace(
                new RegExp(`\\./${oldFolderName}/`, "g"),
                `./${expectedFolderName}/`,
              )
              .replace(
                new RegExp(`${oldFolderName}/`, "g"),
                `${expectedFolderName}/`,
              );

            if (newContent !== content) {
              await this.app.vault.modify(file, this.tidy(newContent));
            }

            return {
              renamed: true,
              message: `Renamed ${oldFolder.path} → ${expectedFolderPath}`,
              oldPath: oldFolder.path,
              newPath: expectedFolderPath,
            };
          } catch (e) {
            console.error("Failed to rename asset folder:", e);
            return {
              renamed: false,
              message: `Failed to rename: ${e.message}`,
            };
          }
        } catch (e) {
          console.error("Asset folder fix error:", e);
          return { renamed: false, message: `Error: ${e.message}` };
        }
      };

      // command: fix asset folder name for current note
      this.addCommand({
        id: "vault-gardener-fix-asset-folder-for-current-note",
        name: "Vault Gardener: Fix asset folder name for current note",
        callback: async () => {
          const file = this.app.workspace.getActiveFile();
          if (!file || file.extension !== "md") {
            new Notice("No active markdown note");
            return;
          }

          const result = await this.fixAssetFolderForNote(file);
          new Notice(result.message);
          if (result.renamed) {
            console.log(
              `Asset folder renamed: ${result.oldPath} → ${result.newPath}`,
            );
          }
        },
      });

      // command: bulk fix asset folder names for ALL notes
      this.addCommand({
        id: "vault-gardener-fix-asset-folders-bulk",
        name: "Vault Gardener: Fix asset folder names for ALL notes",
        callback: async () => {
          const files = this.app.vault.getMarkdownFiles();
          if (!files || files.length === 0) {
            new Notice("No markdown files found");
            return;
          }

          const confirm = window.confirm(
            `Are you sure you want to scan and fix asset folders for all ${files.length} notes? This might take a while.`,
          );
          if (!confirm) return;

          new Notice(
            `Starting bulk asset folder fix for ${files.length} notes...`,
          );
          let renamedCount = 0;
          let processedCount = 0;
          const BATCH_SIZE = 50;

          for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);

            for (const file of batch) {
              try {
                const result = await this.fixAssetFolderForNote(file);
                if (result.renamed) {
                  renamedCount++;
                  console.log(
                    `Renamed asset folder for ${file.path}: ${result.oldPath} -> ${result.newPath}`,
                  );
                }
              } catch (e) {
                console.error(
                  `Failed to fix asset folder for ${file.path}:`,
                  e,
                );
              }
              processedCount++;
            }

            new Notice(
              `Scanned ${processedCount}/${files.length} notes...`,
              1000,
            );
            await this.sleep(10);
          }

          new Notice(
            `Bulk fix complete. Renamed ${renamedCount} asset folders.`,
          );
        },
      });

      // Helper to collect attachments for a note
      this.collectAttachmentsForNote = async (file) => {
        try {
          if (!file || file.extension !== "md")
            return { count: 0, message: "Not a markdown file" };

          const content = await this.app.vault.read(file);
          const cache = this.app.metadataCache.getFileCache(file);

          if (!cache || (!cache.embeds && !cache.links)) {
            return { count: 0, message: "No attachments found" };
          }

          // Calculate target folder
          let folderPathRaw = this.tokenHelper.format(
            this.settings.attachment.folderPath,
            null,
            file,
          );
          // Resolve folder path
          let targetFolderPath = folderPathRaw;
          if (targetFolderPath.startsWith("./")) {
            const parentPath = file.parent.path;
            targetFolderPath =
              (parentPath === "/" ? "" : parentPath + "/") +
              targetFolderPath.substring(2);
          }

          // Ensure folder exists
          if (!this.app.vault.getAbstractFileByPath(targetFolderPath)) {
            await this.app.vault.createFolder(targetFolderPath);
          }

          const links = [...(cache.embeds || []), ...(cache.links || [])];
          let movedCount = 0;
          let newContent = content;
          let contentModified = false;

          // Pre-build inverted backlinks index for O(1) lookup instead of O(N) per attachment
          // This dramatically improves performance for notes with many attachments
          const backlinkCounts = new Map(); // Map<targetPath, Set<sourcePaths>>
          const resolvedLinks = this.app.metadataCache.resolvedLinks;
          for (const sourcePath in resolvedLinks) {
            const targets = resolvedLinks[sourcePath];
            for (const targetPath in targets) {
              if (!backlinkCounts.has(targetPath)) {
                backlinkCounts.set(targetPath, new Set());
              }
              backlinkCounts.get(targetPath).add(sourcePath);
            }
          }

          for (const link of links) {
            const linkPath = link.link;
            const targetFile = this.app.metadataCache.getFirstLinkpathDest(
              linkPath,
              file.path,
            );

            if (!targetFile) continue; // File not found

            // Safety check: ensure file has extension property
            if (!targetFile.extension) {
              console.warn("Target file has no extension:", targetFile.path);
              continue;
            }

            // Check if it's an attachment (image or custom extension)
            const isImage = [
              "png",
              "jpg",
              "jpeg",
              "gif",
              "bmp",
              "svg",
              "webp",
            ].includes(targetFile.extension.toLowerCase());
            const isCustomExtension = this.settings.attachment.reorganize.treatAsAttachmentExtensions.some(
              (ext) =>
                targetFile.name.toLowerCase().endsWith(ext.toLowerCase()) ||
                targetFile.extension.toLowerCase() ===
                ext.toLowerCase().replace(/^\./, ""),
            );

            if (!isImage && !isCustomExtension) continue; // Skip notes

            // --- Phase 3: Path Filtering ---
            // Check excludePathsFromAttachmentCollecting (specific to collection)
            const { excludePathsFromAttachmentCollecting } =
              this.settings.attachment.reorganize;
            let isExcludedFromCollection = false;
            if (
              excludePathsFromAttachmentCollecting &&
              excludePathsFromAttachmentCollecting.length > 0
            ) {
              for (let pattern of excludePathsFromAttachmentCollecting) {
                if (this.matchesPattern(targetFile.path, pattern)) {
                  isExcludedFromCollection = true;
                  break;
                }
              }
            }
            if (isExcludedFromCollection) continue;

            // Also check global exclude/include paths
            if (this.isPathIgnored(targetFile.path)) {
              continue;
            }

            // Check if already in the right place
            // We check if the parent folder path matches targetFolderPath
            if (targetFile.parent.path === targetFolderPath) continue;

            // --- Check for Multiple Usages (using pre-built index for O(1) lookup) ---
            let mode;
            let otherUsages = 0;

            const linkingSources = backlinkCounts.get(targetFile.path);
            if (linkingSources) {
              for (const sourcePath of linkingSources) {
                if (sourcePath !== file.path) {
                  otherUsages++;
                }
              }
            }

            if (otherUsages > 0) {
              // Hardcoded logic: Always Copy if used by multiple notes
              mode = "Copy";
            } else {
              // Not used by others, hardcoded to Move
              mode = "Move";
            }

            // --- Determine Target Filename ---
            let targetFileName = targetFile.name;

            if (this.settings.attachment.reorganize.shouldRenameCollectedAttachments) {
              // Apply renaming logic (same as processNewAttachment)
              let fileNameTemplate = this.tokenHelper.format(
                this.settings.attachment.fileName,
                { name: targetFile.name, basename: targetFile.basename },
                file,
              );

              // Handle extension
              if (
                !fileNameTemplate
                  .toLowerCase()
                  .endsWith(`.${targetFile.extension.toLowerCase()}`)
              ) {
                fileNameTemplate += `.${targetFile.extension}`;
              }
              targetFileName = fileNameTemplate;
            }

            // Handle duplicates
            let targetPath = `${targetFolderPath}/${targetFileName}`;

            if (await this.app.vault.adapter.exists(targetPath)) {
              const separator =
                this.settings.attachment.duplicateSeparator || " ";
              const baseName = targetFileName.substring(
                0,
                targetFileName.lastIndexOf("."),
              );
              const ext = targetFileName.substring(
                targetFileName.lastIndexOf("."),
              );
              let counter = 1;
              while (await this.app.vault.adapter.exists(targetPath)) {
                targetPath = `${targetFolderPath}/${baseName}${separator}${counter}${ext}`;
                counter++;
              }
            }

            try {
              if (mode === "Copy") {
                await this.app.vault.copy(targetFile, targetPath);
                movedCount++;

                const newFile = this.app.vault.getAbstractFileByPath(targetPath);
                if (newFile) {
                  const newLink = this.app.fileManager.generateMarkdownLink(newFile, file);
                  if (newContent.includes(link.original)) {
                    newContent = newContent.split(link.original).join(newLink);
                    contentModified = true;
                  }
                }
              } else {
                // Move Mode (Default)
                await this.app.fileManager.renameFile(targetFile, targetPath);
                movedCount++;
              }
            } catch (e) {
              console.error(`Failed to process ${targetFile.path}`, e);
            }
          }

          if (contentModified) {
            await this.app.vault.modify(file, this.tidy(newContent));
          }

          return {
            count: movedCount,
            message: `Collected ${movedCount} attachments`,
          };
        } catch (e) {
          console.error("Collect attachments failed:", e);
          return { count: 0, message: `Error: ${e.message}` };
        }
      };

      // Helper to reorganize attachments for a note (combines fix folder, rename files, collect)
      this.reorganizeAttachmentsForNote = async (file) => {
        if (!file || file.extension !== "md") {
          new Notice("No active markdown note");
          return;
        }

        new Notice(`Reorganizing attachments for "${file.basename}"...`);
        let totalRenamedFolders = 0;
        let totalRenamedFiles = 0;
        let totalCollected = 0;

        try {
          // 1. Rename attachment folder if necessary
          if (this.settings.attachment.reorganize.shouldRenameAttachmentFolder) {
            const folderResult = await this.fixAssetFolderForNote(file);
            if (folderResult.renamed) {
              totalRenamedFolders++;
              console.log(`Renamed folder for ${file.basename}: ${folderResult.oldPath} -> ${folderResult.newPath}`);
            }
          }

          // 2. Rename attachment files within the folder if necessary
          if (this.settings.attachment.reorganize.shouldRenameAttachmentFiles) {
            const content = await this.app.vault.read(file);
            const titleMatch = content
              .split("\n")
              .find((l) => l.match(/^#\s+(.+)$/));
            const title = titleMatch
              ? titleMatch.replace(/^#\s+/, "").trim()
              : file.basename;
            const currentSlug = this.slugify(title);

            const folderPath = file.path.includes("/")
              ? file.path.substring(0, file.path.lastIndexOf("/"))
              : "";
            const expectedFolderName = `${currentSlug}_assets`;
            const assetsFolderPath = folderPath
              ? `${folderPath}/${expectedFolderName}`
              : expectedFolderName;

            const assetsFolder = this.app.vault.getAbstractFileByPath(assetsFolderPath);

            if (assetsFolder instanceof obsidian.TFolder) {
              const filesInFolder = this.getFilesRecursive(assetsFolder);
              for (const attachmentFile of filesInFolder) {
                const oldFileName = attachmentFile.name;
                const fileInfo = {
                  name: attachmentFile.name,
                  basename: attachmentFile.basename,
                };
                let newFileName = this.tokenHelper.format(
                  this.settings.attachment.fileName,
                  fileInfo,
                  file,
                );

                // Sanitize and add extension
                newFileName = this.applySafeFilenameRules(newFileName);
                if (!newFileName.toLowerCase().endsWith(`.${attachmentFile.extension.toLowerCase()}`)) {
                  newFileName += `.${attachmentFile.extension}`;
                }

                if (newFileName !== oldFileName) {
                  const newPath = `${assetsFolderPath}/${newFileName}`;
                  try {
                    await this.app.fileManager.renameFile(attachmentFile, newPath);
                    totalRenamedFiles++;
                    console.log(`Renamed attachment file: ${oldFileName} -> ${newFileName}`);
                  } catch (e) {
                    console.error(`Failed to rename attachment ${oldFileName}:`, e);
                  }
                }
              }
            }
          }

          // 3. Collect attachments (move/copy to the correct folder)
          const collectResult = await this.collectAttachmentsForNote(file);
          totalCollected += collectResult.count || 0;

          new Notice(
            `Reorganization complete for "${file.basename}": ${totalRenamedFolders} folder(s) renamed, ${totalRenamedFiles} file(s) renamed, ${totalCollected} attachment(s) collected.`,
          );
        } catch (e) {
          console.error("Reorganize attachments failed:", e);
          new Notice("Reorganize attachments failed: " + e.message);
        }
      };

      // command: collect attachments for current note
      this.addCommand({
        id: "vault-gardener-reorganize-all",
        name: "Reorganize attachments for ALL notes",
        callback: async () => {
          const files = this.app.vault.getMarkdownFiles();
          if (!files || files.length === 0) {
            new Notice("No markdown files found");
            return;
          }

          const confirm = window.confirm(
            `Are you sure you want to reorganize attachments for all ${files.length} notes? This might take a while.`,
          );
          if (!confirm) return;

          new Notice(`Starting bulk reorganize for ${files.length} notes...`);
          const BATCH_SIZE = 50;

          for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);
            for (const file of batch) {
              try {
                // We call reorganizeAttachmentsForNote but suppress notices if possible?
                // The function currently sends Notices. We might want to silence them or just let them spam (bad).
                // Ideally we refactor reorganizeAttachmentsForNote to take a 'silent' flag, but for now let's just run it.
                // The user asked for the command, we deliver.
                await this.reorganizeAttachmentsForNote(file);
              } catch (e) {
                console.error(`Failed to reorganize ${file.path}: `, e);
              }
            }
            new Notice(`Processed ${Math.min(i + BATCH_SIZE, files.length)}/${files.length} notes...`, 1000);
            await this.sleep(10);
          }
          new Notice(`Bulk reorganize complete.`);
        }
      });

      this.addCommand({
        id: "vault-gardener-collect-attachments",
        name: "Vault Gardener: Collect attachments for current note",
        callback: async () => {
          const file = this.app.workspace.getActiveFile();
          if (!file) {
            new Notice("No active file");
            return;
          }
          const result = await this.collectAttachmentsForNote(file);
          new Notice(result.message);
        },
      });

      // command: collect attachments in current folder
      this.addCommand({
        id: "vault-gardener-collect-attachments-in-folder",
        name: "Vault Gardener: Collect attachments in current folder",
        callback: async () => {
          const activeFile = this.app.workspace.getActiveFile();
          if (!activeFile) {
            new Notice("No active file");
            return;
          }

          const folder = activeFile.parent;
          const files = folder.children.filter((f) => f.extension === "md");

          if (files.length === 0) {
            new Notice("No markdown files in this folder");
            return;
          }

          new Notice(
            `Collecting attachments for ${files.length} notes in ${folder.name}...`,
          );
          let totalMoved = 0;

          for (const file of files) {
            const result = await this.collectAttachmentsForNote(file);
            totalMoved += result.count || 0;
          }

          new Notice(`Collected ${totalMoved} attachments from ${folder.name}`);
        },
      });

      // command: collect attachments in entire vault
      this.addCommand({
        id: "vault-gardener-collect-attachments-in-vault",
        name: "Vault Gardener: Collect attachments in entire vault",
        callback: async () => {
          const files = this.app.vault.getMarkdownFiles();

          const confirm = window.confirm(
            `This will collect attachments for all ${files.length} notes. Continue?`,
          );
          if (!confirm) return;

          new Notice(`Collecting attachments for ${files.length} notes...`);
          let totalMoved = 0;

          for (const file of files) {
            const result = await this.collectAttachmentsForNote(file);
            totalMoved += result.count || 0;

            // Yield to UI every 10 files
            if (totalMoved % 10 === 0) {
              await new Promise((r) => setTimeout(r, 10));
            }
          }

          new Notice(
            `Vault collection complete. Moved ${totalMoved} attachments.`,
          );
        },
      });

      // --- Safe Filename Linter Commands ---
      this.addCommand({
        id: "lint-current-file-filename",
        name: "Lint the current filename",
        checkCallback: (checking) => {
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile) {
            if (!checking) {
              this.lintFilename(activeFile);
            }
            return true;
          }
          return false;
        }
      });

      this.addCommand({
        id: "lint-all-filenames",
        name: "Lint all filenames in the vault",
        callback: async () => {
          const files = this.app.vault.getFiles();

          const confirm = window.confirm(
            `This will lint ${files.length} filenames. Continue?`
          );
          if (!confirm) return;

          new Notice(`Linting ${files.length} filenames...`);

          let lintedCount = 0;
          const BATCH_SIZE = 50;

          for (let i = 0; i < files.length; i += BATCH_SIZE) {
            const batch = files.slice(i, i + BATCH_SIZE);

            for (const file of batch) {
              try {
                await this.lintFilename(file);
                lintedCount++;
              } catch (e) {
                console.error(`Failed to lint ${file.path}:`, e);
              }
            }

            // Show progress and yield to UI
            new Notice(
              `Linting filenames... ${Math.min(i + BATCH_SIZE, files.length)}/${files.length}`,
              1000
            );
            await this.sleep(10);
          }

          new Notice(`Linting complete. Processed ${lintedCount} files.`);
        }
      });

      // --- Reorganize Attachments Command ---
      this.addCommand({
        id: "reorganize-attachments-current-note",
        name: "Reorganize attachments for current note",
        checkCallback: (checking) => {
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile) {
            if (!checking) {
              this.reorganizeAttachmentsForNote(activeFile);
            }
            return true;
          }
          return false;
        }
      });


      // Debounced onCreate handler
      this.pendingFiles = new Set();
      this.debounceTimer = null;

      this.processPendingFiles = async () => {
        if (this.pendingFiles.size === 0) return;

        const filesToProcess = Array.from(this.pendingFiles);
        this.pendingFiles.clear();
        this.debounceTimer = null;

        console.log(`Processing ${filesToProcess.length} new files...`);

        // Process in batches if there are many
        const BATCH_SIZE = 50;
        for (let i = 0; i < filesToProcess.length; i += BATCH_SIZE) {
          const batch = filesToProcess.slice(i, i + BATCH_SIZE);
          await Promise.all(
            batch.map(async (file) => {
              try {
                // Double check file still exists and is markdown
                // We just need to check if it has the right extension
                if (file && file.extension === "md") {
                  await this.generateTagsForNote(file, false);
                }
              } catch (e) {
                console.error(`Error processing new file ${file.path}:`, e);
              }
            }),
          );
          if (i + BATCH_SIZE < filesToProcess.length) {
            await new Promise((r) => setTimeout(r, 100)); // yield
          }
        }

        if (filesToProcess.length > 1) {
          new Notice(`Auto-tagged ${filesToProcess.length} new notes.`);
        } else if (filesToProcess.length === 1) {
          // Single file notice is handled by generateTagsForNote if we passed true,
          // but we passed false to avoid spam. So we can show a summary here or rely on the user seeing the tags.
          // Let's show a subtle notice for single files too if desired, or keep it silent.
          // For now, let's just log it.
          console.log("Auto-tagged 1 new note.");
        }
      };

      this.processNewAttachment = async (file) => {
        try {
          if (!this.settings.attachment.enabled) return;

          // --- Phase 3: Path Filtering ---
          // Early exit if this file's path is ignored
          if (this.isPathIgnored(file.path)) {
            return;
          }

          const activeFile = this.app.workspace.getActiveFile();
          if (!activeFile || activeFile.extension !== "md") return;

          // Safety check: ensure file has extension property
          if (!file.extension) {
            console.warn("File has no extension:", file.path);
            return;
          }

          // Check if file is an attachment
          const isImage = [
            "png",
            "jpg",
            "jpeg",
            "gif",
            "bmp",
            "svg",
            "webp",
          ].includes(file.extension.toLowerCase());
          const isCustomExtension = this.settings.attachment.reorganize.treatAsAttachmentExtensions.some(
            (ext) =>
              file.name.toLowerCase().endsWith(ext.toLowerCase()) ||
              file.extension.toLowerCase() ===
              ext.toLowerCase().replace(/^\./, ""),
          );

          // If it's markdown and NOT a custom extension (like .excalidraw.md), ignore it
          if (file.extension === "md" && !isCustomExtension) return;

          // If it's not an image and not a custom extension, and we only want to process specific things...
          // Actually, the original logic processed EVERYTHING that wasn't markdown.
          // We should maintain that, but now ALLOW markdown if it matches custom extension.

          // Logic:
          // 1. If MD and NOT custom extension -> Ignore (it's a note)
          // 2. If MD and IS custom extension -> Process
          // 3. If NOT MD -> Process (it's a generic attachment)

          // --- Pasted Image Detection ---
          const pastedImageRegex = /Pasted image (?<Timestamp>\d{14})/;
          const match = pastedImageRegex.exec(file.name);
          let isPastedImage = false;
          if (match && match.groups && match.groups.Timestamp) {
            const timestamp = window.moment(
              match.groups.Timestamp,
              "YYYYMMDDHHmmss",
            );
            if (timestamp.isValid()) {
              // Check if created within last 60 seconds (generous buffer for file system lag)
              // CAL uses 10s, but 60s is safer for slower machines/sync.
              const diff = window.moment().diff(timestamp, "seconds");
              if (Math.abs(diff) < 60) {
                isPastedImage = true;
              }
            }
          }

          // --- Initialize variables for file processing ---
          let fileToMove = file;
          const folderPathRaw = this.tokenHelper.format(
            this.settings.attachment.folderPath,
            null,
            activeFile,
          );

          // --- PNG to JPEG Conversion ---
          if (
            this.settings.attachment.convertPngToJpeg &&
            file.extension.toLowerCase() === 'png'
          ) {
            const quality = this.settings.attachment.jpegQuality || 0.8;
            const converted = await this.convertPngToJpeg(file, quality);

            if (converted) {
              // Create new JPEG file
              const jpegPath = file.path.replace(/\.png$/i, '.jpg');
              await this.app.vault.createBinary(jpegPath, converted.arrayBuffer);

              // Delete original PNG
              await this.app.vault.delete(file);

              // Update fileToMove to the new JPEG file
              fileToMove = this.app.vault.getAbstractFileByPath(jpegPath);

              if (!fileToMove) {
                console.error('Failed to get converted JPEG file');
                return;
              }

              new Notice(`Converted ${file.name} to JPEG`);
            } else {
              console.log('PNG to JPEG conversion failed, keeping original PNG');
            }
          }

          let fileName = this.tokenHelper.format(
            this.settings.attachment.fileName,
            { name: fileToMove.name, basename: fileToMove.basename },
            activeFile,
          );

          // Phase 2: Sanitize File Name
          fileName = this.applySafeFilenameRules(fileName);

          // Handle extension
          if (
            !fileName
              .toLowerCase()
              .endsWith(`.${fileToMove.extension.toLowerCase()}`)
          ) {
            fileName += `.${fileToMove.extension}`;
          }

          // Resolve folder path
          let targetFolderPath = folderPathRaw;
          if (targetFolderPath.startsWith("./")) {
            const parentPath = activeFile.parent.path;
            targetFolderPath =
              (parentPath === "/" ? "" : parentPath + "/") +
              targetFolderPath.substring(2);
          }

          if (!this.app.vault.getAbstractFileByPath(targetFolderPath)) {
            try {
              await this.app.vault.createFolder(targetFolderPath);
            } catch (e) {
              // Ignore error if folder already exists (race condition)
              if (!this.app.vault.getAbstractFileByPath(targetFolderPath)) {
                console.error("Failed to create folder:", e);
              }
            }
          }

          let targetPath = `${targetFolderPath}/${fileName}`;

          // Handle Duplicates
          if (await this.app.vault.adapter.exists(targetPath)) {
            const separator =
              this.settings.attachment.duplicateSeparator || " ";
            const baseName = fileName.substring(0, fileName.lastIndexOf("."));
            const ext = fileName.substring(fileName.lastIndexOf("."));
            let counter = 1;

            while (await this.app.vault.adapter.exists(targetPath)) {
              targetPath = `${targetFolderPath}/${baseName}${separator}${counter}${ext}`;
              counter++;
            }
          }

          await this.app.fileManager.renameFile(fileToMove, targetPath);
          new Notice(`Moved attachment to ${targetFolderPath}`);

          // --- Markdown URL Format Application ---
          if (this.settings.attachment.markdownUrlFormat) {
            const format = this.settings.attachment.markdownUrlFormat;
            const finalFile = this.app.vault.getAbstractFileByPath(targetPath);

            if (finalFile) {
              // Generate formatted link
              let linkString = this.tokenHelper.format(
                format,
                finalFile,
                activeFile,
              );

              // Wait for metadata cache to update using a one-shot event listener
              // This is more reliable than setTimeout across different machine speeds
              const updateLink = async (updatedFile) => {
                if (updatedFile.path !== activeFile.path) return;

                // Unregister immediately to prevent multiple firings
                this.app.metadataCache.off('changed', updateLink);

                const cache = this.app.metadataCache.getFileCache(activeFile);
                if (cache && cache.links) {
                  const link = cache.links.find(
                    (l) => l.link === targetPath || l.link === finalFile.name,
                  );
                  if (link) {
                    const content = await this.app.vault.read(activeFile);
                    const start = link.position.start.offset;
                    const end = link.position.end.offset;
                    const linkText = content.substring(start, end);

                    if (
                      linkText.includes(finalFile.name) ||
                      linkText.includes(finalFile.basename)
                    ) {
                      const newContent =
                        content.substring(0, start) +
                        linkString +
                        content.substring(end);
                      await this.app.vault.modify(activeFile, this.tidy(newContent));
                      console.log("Applied Markdown URL Format:", linkString);
                    }
                  }
                }
              };

              // Register one-shot listener with timeout fallback
              this.app.metadataCache.on('changed', updateLink);

              // Safety timeout to remove listener if cache event never fires
              setTimeout(() => {
                this.app.metadataCache.off('changed', updateLink);
              }, 5000);
            }
          }
        } catch (e) {
          console.error("Failed to process attachment:", e);
          new Notice("Attachment move failed: " + e.message);
        }
      };

      // Register folder context menu
      this.registerEvent(
        this.app.workspace.on("file-menu", (menu, file) => {
          // Only show for folders
          if (file.children !== undefined) {
            menu.addItem((item) => {
              item
                .setTitle("Collect attachments in folder")
                .setIcon("folder-sync")
                .onClick(async () => {
                  const files = file.children.filter(
                    (f) => f.extension === "md",
                  );

                  if (files.length === 0) {
                    new Notice("No markdown files in this folder");
                    return;
                  }

                  new Notice(
                    `Collecting attachments for ${files.length} notes in ${file.name}...`,
                  );
                  let totalMoved = 0;

                  // Process in batches to prevent UI freeze
                  const BATCH_SIZE = 10;
                  for (let i = 0; i < files.length; i += BATCH_SIZE) {
                    const batch = files.slice(i, i + BATCH_SIZE);

                    for (const mdFile of batch) {
                      try {
                        const result = await this.collectAttachmentsForNote(mdFile);
                        totalMoved += result.count || 0;
                      } catch (e) {
                        console.error(`Failed to collect attachments for ${mdFile.path}:`, e);
                      }
                    }

                    // Show progress and yield
                    if (files.length > BATCH_SIZE) {
                      new Notice(
                        `Processing... ${Math.min(i + BATCH_SIZE, files.length)}/${files.length}`,
                        1000
                      );
                      await this.sleep(10);
                    }
                  }

                  new Notice(
                    `Collected ${totalMoved} attachments from ${file.name}`,
                  );
                });
            });
          }
        }),
      );

      // Debounced attachment processing queue
      // Handles rapid drops/pastes by queueing files and processing with delay
      this.attachmentQueue = [];
      this.attachmentProcessTimeout = null;

      const processAttachmentQueue = async () => {
        if (this.attachmentQueue.length === 0) return;

        const filesToProcess = [...this.attachmentQueue];
        this.attachmentQueue = [];

        for (const file of filesToProcess) {
          try {
            await this.processNewAttachment(file);
          } catch (e) {
            console.error(`Failed to process attachment ${file.path}:`, e);
          }
        }
      };

      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (!file) return;

          // Only handle Attachment Management
          if (this.settings.attachment.enabled && file.extension !== "md") {
            // Add to queue and debounce processing
            this.attachmentQueue.push(file);

            if (this.attachmentProcessTimeout) {
              clearTimeout(this.attachmentProcessTimeout);
            }

            // Process queue after 200ms of no new files
            this.attachmentProcessTimeout = setTimeout(processAttachmentQueue, 200);
          }
        }),
      );

      // --- Phase 5: Deep System Integrations ---

      // 1. Mobile Support (Capacitor Integration)
      if (this.app.isMobile && window.Capacitor) {
        const originalImportFiles = this.app.shareReceiver?.importFiles;
        if (originalImportFiles) {
          this.app.shareReceiver.importFiles = async (files) => {
            // Pre-process files (convert URIs)
            const processedFiles = await Promise.all(
              files.map(async (f) => {
                if (f.uri && window.Capacitor.convertFileSrc) {
                  try {
                    const srcUri = window.Capacitor.convertFileSrc(f.uri);
                    const response = await fetch(srcUri);
                    const arrayBuffer = await response.arrayBuffer();
                    return { ...f, arrayBuffer };
                  } catch (e) {
                    console.error("Failed to convert mobile file src:", e);
                    return f;
                  }
                }
                return f;
              }),
            );

            // Call original import
            const result = await originalImportFiles.call(
              this.app.shareReceiver,
              processedFiles,
            );

            // Trigger VG processing for imported files
            for (const f of result) {
              const file = this.app.vault.getAbstractFileByPath(f.path);
              if (file) await this.processNewAttachment(file);
            }
            return result;
          };
        }
      }

      // 2. Vault Config Override (getConfig hook)
      // Tricks other plugins into seeing our dynamic attachment folder
      this.originalGetConfig = this.app.vault.getConfig;
      this.app.vault.getConfig = (key) => {
        if (key === "attachmentFolderPath") {
          if (
            this.settings.attachment.enabled &&
            this.settings.attachment.folderPath
          ) {
            const activeFile = this.app.workspace.getActiveFile();
            if (activeFile) {
              // We need to resolve the folder path for the active file
              // This is a simplified resolution (no date tokens) for config purposes
              // Ideally we'd reuse the full resolution logic, but this is a synchronous hot path.
              // Let's do a basic slug replacement if possible.
              let folderPath = this.tokenHelper.format(
                this.settings.attachment.folderPath,
                null,
                file,
              );
              // Remove leading ./ if present for Obsidian config compatibility
              if (folderPath.startsWith("./"))
                folderPath = folderPath.substring(2);
              return folderPath;
            }
          }
        }
        return this.originalGetConfig.call(this.app.vault, key);
      };

      // 3. Link Generation Hook
      // Applies markdownUrlFormat natively
      // 3. Link Generation Hook
      // Applies markdownUrlFormat natively
      this.originalGenerateMarkdownLink = this.app.fileManager.generateMarkdownLink;
      this.app.fileManager.generateMarkdownLink = (
        file,
        sourcePath,
        subpath,
        alias,
      ) => {
        const link = this.originalGenerateMarkdownLink.call(
          this.app.fileManager,
          file,
          sourcePath,
          subpath,
          alias,
        );

        if (this.settings.attachment.markdownUrlFormat) {
          const format = this.settings.attachment.markdownUrlFormat;
          const activeFile = this.app.workspace.getActiveFile();
          if (activeFile) {
            return this.tokenHelper.format(format, file, activeFile);
          }
        }
        return link;
      };

      console.log("Vault Gardener loaded successfully");
    } catch (e) {
      console.error("Vault Gardener failed to load:", e);
      throw e; // Re-throw to show error in Obsidian
    }
  }

  onunload() {
    if (this.originalGetConfig) {
      this.app.vault.getConfig = this.originalGetConfig;
    }
    if (this.originalGenerateMarkdownLink) {
      this.app.fileManager.generateMarkdownLink = this.originalGenerateMarkdownLink;
    }
    console.log("Vault Gardener unloaded");
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    // Deep merge attachment settings to ensure new properties like 'reorganize' are present
    this.settings.attachment = Object.assign({}, DEFAULT_SETTINGS.attachment, this.settings.attachment);
    // Deep merge reorganize settings
    this.settings.attachment.reorganize = Object.assign({}, DEFAULT_SETTINGS.attachment.reorganize, this.settings.attachment.reorganize);
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
};

class VaultGardenerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Vault Gardener Settings" });

    // --- Helper for Custom Components ---
    const addCodeHighlighter = (setting, callback) => {
      const component = new CodeHighlighterComponent(setting.controlEl);
      setting.components.push(component);
      callback(component);
      return setting;
    };

    const addMultipleText = (setting, callback) => {
      const component = new MultipleTextComponent(setting.controlEl);
      setting.components.push(component);
      callback(component);
      return setting;
    };

    const addTypedDropdown = (setting, callback) => {
      const component = new TypedDropdownComponent(setting.controlEl);
      setting.components.push(component);
      callback(component);
      return setting;
    };

    // --- 1. Location for new attachments ---
    const folderSetting = new Setting(containerEl)
      .setName("Location for new attachments")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Start with ");
          frag.createEl("code", { text: "." });
          frag.appendText(" to use relative path.");
          frag.createEl("br");
          frag.appendText("See available ");
          frag.createEl("a", {
            href: "https://github.com/RainCat1998/obsidian-custom-attachment-location?tab=readme-ov-file#tokens",
            text: "tokens",
          });
          frag.createEl("br");
          frag.appendText("Dot-folders like ");
          frag.createEl("code", { text: ".attachments" });
          frag.appendText(
            " are not recommended, because Obsidian doesn't track them. You might need to use ",
          );
          frag.createEl("a", {
            href: "https://github.com/polyipseity/obsidian-show-hidden-files/",
            text: "Show Hidden Files",
          });
          frag.appendText(" Plugin to manage them.");
        }),
      );
    addCodeHighlighter(folderSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.folderPath)
        .onChange(async (value) => {
          this.plugin.settings.attachment.folderPath = value;
          await this.plugin.saveSettings();
        });
      component.initPrism(); // Initialize syntax highlighting
    });

    // --- 2. Generated attachment file name ---
    const fileNameSetting = new Setting(containerEl)
      .setName("Generated attachment file name")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("See available ");
          frag.createEl("a", {
            href: "https://github.com/RainCat1998/obsidian-custom-attachment-location?tab=readme-ov-file#tokens",
            text: "tokens",
          });
        }),
      );
    addCodeHighlighter(fileNameSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.fileName)
        .onChange(async (value) => {
          this.plugin.settings.attachment.fileName = value;
          await this.plugin.saveSettings();
        });
      component.initPrism();
    });

    // --- 3. Markdown URL format ---
    const urlFormatSetting = new Setting(containerEl)
      .setName("Markdown URL format")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "Format for the URL that will be inserted into Markdown.",
          );
          frag.createEl("br");
          frag.appendText("See available ");
          frag.createEl("a", {
            href: "https://github.com/RainCat1998/obsidian-custom-attachment-location?tab=readme-ov-file#tokens",
            text: "tokens",
          });
          frag.createEl("br");
          frag.appendText("Leave blank to use the default format.");
        }),
      );
    addCodeHighlighter(urlFormatSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.markdownUrlFormat)
        .onChange(async (value) => {
          this.plugin.settings.attachment.markdownUrlFormat = value;
          await this.plugin.saveSettings();
        });
      component.initPrism();
    });



    // --- Reorganize Section ---
    containerEl.createEl("h3", { text: "Attachment Reorganization" });
    containerEl.createEl("p", {
      text: "These settings apply to the 'Reorganize attachments' command.",
      cls: "setting-item-description"
    });

    // --- Rename attachment folder ---
    new Setting(containerEl)
      .setName("Rename attachment folder")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "Automatically rename attachment folder if folder name contains ",
          );
          frag.createEl("code", { text: "${noteFileName}" });
          frag.appendText(" when reorganizing.");
        }),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.attachment.reorganize.shouldRenameAttachmentFolder)
          .onChange(async (value) => {
            this.plugin.settings.attachment.reorganize.shouldRenameAttachmentFolder = value;
            await this.plugin.saveSettings();
          }),
      );

    // --- Rename attachment files ---
    new Setting(containerEl)
      .setName("Rename attachment files")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "Automatically rename attachment files if file name contains ",
          );
          frag.createEl("code", { text: "${noteFileName}" });
          frag.appendText(" when reorganizing.");
        }),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.attachment.reorganize.shouldRenameAttachmentFiles)
          .onChange(async (value) => {
            this.plugin.settings.attachment.reorganize.shouldRenameAttachmentFiles = value;
            await this.plugin.saveSettings();
          }),
      );

    // --- Should rename collected attachments ---
    new Setting(containerEl)
      .setName("Should rename collected attachments")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("If enabled, attachments processed via ");
          frag.createEl("code", { text: "Collect attachments" });
          frag.appendText(" commands will be renamed according to the ");
          frag.createEl("code", { text: "Generated attachment file name" });
          frag.appendText(" setting.");
        }),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(
            this.plugin.settings.attachment.reorganize.shouldRenameCollectedAttachments,
          )
          .onChange(async (value) => {
            this.plugin.settings.attachment.reorganize.shouldRenameCollectedAttachments =
              value;
            await this.plugin.saveSettings();
          }),
      );

    // --- PNG to JPEG Conversion ---
    new Setting(containerEl)
      .setName("Convert PNG to JPEG")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "Automatically convert pasted/dragged PNG images to JPEG format. "
          );
          frag.appendText("This can significantly reduce file sizes. ");
          frag.createEl("br");
          frag.appendText("⚠️ Note: Transparency will be replaced with a white background.");
        }),
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.attachment.convertPngToJpeg || false)
          .onChange(async (value) => {
            this.plugin.settings.attachment.convertPngToJpeg = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("JPEG quality")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Quality for PNG to JPEG conversion (0-100%). ");
          frag.appendText("Lower values = smaller files, higher values = better quality.");
        }),
      )
      .addSlider((slider) =>
        slider
          .setLimits(10, 100, 5)
          .setValue((this.plugin.settings.attachment.jpegQuality || 0.8) * 100)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.attachment.jpegQuality = value / 100;
            await this.plugin.saveSettings();
          }),
      );

    // --- Duplicate name separator ---
    new Setting(containerEl)
      .setName("Duplicate name separator")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "When you are pasting/dragging a file with the same name as an existing file, this separator will be added to the file name.",
          );
          frag.createEl("br");
          frag.appendText("E.g., when you are dragging file ");
          frag.createEl("code", { text: "existingFile.pdf" });
          frag.appendText(", it will be renamed to ");
          frag.createEl("code", { text: "existingFile 1.pdf" });
          frag.appendText(", ");
          frag.createEl("code", { text: "existingFile 2.pdf" });
          frag.appendText(", etc, getting the first name available.");
        }),
      )
      .addText((text) =>
        text
          .setValue(
            this.plugin.visualizeSpaces(this.plugin.settings.attachment.duplicateSeparator),
          )
          .onChange(async (value) => {
            this.plugin.settings.attachment.duplicateSeparator =
              this.plugin.parseVisualizedSpaces(value);
            await this.plugin.saveSettings();
          }),
      );

    // Removed: Empty attachment folder behavior (Default: Delete)
    containerEl.createEl("p", {
      text: "Note: Empty attachment folders will be automatically deleted.",
      cls: "setting-item-description"
    });

    // Removed: Collect attachment used by multiple notes mode (Default: Copy)
    containerEl.createEl("p", {
      text: "Note: Attachments used by multiple notes will be copied when collecting.",
      cls: "setting-item-description"
    });


    // --- Include paths ---
    const includePathsSetting = new Setting(containerEl)
      .setName("Include paths")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Include notes from the following paths.");
          frag.createEl("br");
          frag.appendText("Insert each path on a new line.");
          frag.createEl("br");
          frag.appendText("You can use path string or ");
          frag.createEl("code", { text: "/regular expression/." });
          frag.createEl("br");
          frag.appendText("If the setting is empty, all notes are included.");
        }),
      );
    addMultipleText(includePathsSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.includePaths)
        .onChange(async (value) => {
          this.plugin.settings.attachment.includePaths = value;
          await this.plugin.saveSettings();
        });
    });

    // --- Exclude paths ---
    const excludePathsSetting = new Setting(containerEl)
      .setName("Exclude paths")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Exclude notes from the following paths when reorganizing.");
          frag.createEl("br");
          frag.appendText("Insert each path on a new line.");
          frag.createEl("br");
          frag.appendText("You can use path string or ");
          frag.createEl("code", { text: "/regular expression/." });
          frag.createEl("br");
          frag.appendText("If the setting is empty, no notes are excluded.");
        }),
      );
    addMultipleText(excludePathsSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.reorganize.excludePaths)
        .onChange(async (value) => {
          this.plugin.settings.attachment.reorganize.excludePaths = value;
          await this.plugin.saveSettings();
        });
    });

    // --- Exclude paths from attachment collecting ---
    const excludeCollectSetting = new Setting(containerEl)
      .setName("Exclude paths from attachment collecting")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Exclude attachments from the following paths when ");
          frag.createEl("code", { text: "Collect attachments" });
          frag.appendText(" command is executed or when reorganizing.");
          frag.createEl("br");
          frag.appendText("Insert each path on a new line.");
          frag.createEl("br");
          frag.appendText("You can use path string or ");
          frag.createEl("code", { text: "/regular expression/." });
          frag.createEl("br");
          frag.appendText(
            "If the setting is empty, no paths are excluded from attachment collecting.",
          );
        }),
      );
    addMultipleText(excludeCollectSetting, (component) => {
      component
        .setValue(
          this.plugin.settings.attachment.reorganize.excludePathsFromAttachmentCollecting,
        )
        .onChange(async (value) => {
          this.plugin.settings.attachment.reorganize.excludePathsFromAttachmentCollecting =
            value;
          await this.plugin.saveSettings();
        });
    });

    // --- 19. Custom tokens ---
    const customTokensSetting = new Setting(containerEl)
      .setName("Custom tokens")
      .setDesc(
        createFragment((frag) => {
          frag.appendText(
            "Custom tokens to be used in the attachment folder path and pasted file name.",
          );
          frag.createEl("br");
          frag.appendText("See ");
          frag.createEl("a", {
            href: "https://github.com/RainCat1998/obsidian-custom-attachment-location?tab=readme-ov-file#custom-tokens",
            text: "documentation",
          });
          frag.appendText(" for more information.");
          frag.createEl("br");
          frag.appendText(
            "⚠️ Custom tokens can be an arbitrary JavaScript code. If poorly written, it can cause the data loss. Use it at your own risk.",
          );
        }),
      );
    addCodeHighlighter(customTokensSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.customTokensStr)
        .onChange(async (value) => {
          this.plugin.settings.attachment.customTokensStr = value;
          this.plugin.tokenHelper.loadCustomTokens(value);
          await this.plugin.saveSettings();
        });
      component.inputEl.addClass("custom-tokens-setting-control");
      component.initPrism();
      component.setPlaceholder(SAMPLE_CUSTOM_TOKENS);
    });
    // Reset button
    new Setting(containerEl).addButton((button) =>
      button
        .setButtonText("Reset to sample custom tokens")
        .setWarning()
        .onClick(async () => {
          if (confirm("Are you sure you want to reset custom tokens?")) {
            this.plugin.settings.attachment.customTokensStr =
              SAMPLE_CUSTOM_TOKENS;
            this.plugin.tokenHelper.loadCustomTokens(
              this.plugin.settings.attachment.customTokensStr,
            );
            await this.plugin.saveSettings();
            this.display(); // Refresh UI
          }
        }),
    );

    // --- 20. Treat as attachment extensions ---
    // --- Treat as attachment extensions ---
    const extensionsSetting = new Setting(containerEl)
      .setName("Treat as attachment extensions")
      .setDesc(
        createFragment((frag) => {
          frag.appendText("Treat files with these extensions as attachments.");
          frag.createEl("br");
          frag.appendText("By default, ");
          frag.createEl("code", { text: ".md" });
          frag.appendText(", ");
          frag.createEl("code", { text: ".canvas" });
          frag.appendText(" and ");
          frag.createEl("code", { text: ".base" });
          frag.appendText(
            " linked files are not treated as attachments and are not moved with the note.",
          );
          frag.createEl("br");
          frag.appendText("You can add custom extensions, e.g. ");
          frag.createEl("code", { text: ".foo.md" });
          frag.appendText(", ");
          frag.createEl("code", { text: ".bar.canvas" });
          frag.appendText(", ");
          frag.createEl("code", { text: ".baz.base" });
          frag.appendText(", to override this behavior.");
        }),
      );
    addMultipleText(extensionsSetting, (component) => {
      component
        .setValue(this.plugin.settings.attachment.reorganize.treatAsAttachmentExtensions)
        .onChange(async (value) => {
          this.plugin.settings.attachment.reorganize.treatAsAttachmentExtensions = value;
          await this.plugin.saveSettings();
        });
    });



    // --- Safe Filename Linter Settings ---
    containerEl.createEl("h3", { text: "Safe Filename Linter" });
    containerEl.createEl("p", {
      text: "Replace unsafe characters ( [ ] # ^ | : * ? \" < > ) in filenames."
    });

    new Setting(containerEl)
      .setName("Enable Safe Filename Linter")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.safeFilename.enabled)
          .onChange(async (value) => {
            this.plugin.settings.safeFilename.enabled = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Replacement Character")
      .setDesc("Character to replace unsafe characters with.")
      .addText((text) =>
        text
          .setValue(this.plugin.settings.safeFilename.replacementChar)
          .onChange(async (value) => {
            this.plugin.settings.safeFilename.replacementChar = value;
            await this.plugin.saveSettings();
          }),
      );

    // --- Tidy Notes Settings ---
    containerEl.createEl("h3", { text: "Tidy Notes" });
    containerEl.createEl("p", {
      text: "Apply standard formatting rules when modifying notes (sanitize YAML, trim whitespace, collapse blank lines, standardize bullets, fix headings)."
    });

    new Setting(containerEl)
      .setName("Tidy notes when modifying")
      .setDesc("Automatically apply formatting rules when Vault Gardener modifies a note.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableTidy)
          .onChange(async (value) => {
            this.plugin.settings.enableTidy = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Update YAML timestamps")
      .setDesc("Automatically add 'created' and update 'modified' dates in YAML frontmatter.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableTimestamp)
          .onChange(async (value) => {
            this.plugin.settings.enableTimestamp = value;
            await this.plugin.saveSettings();
          }),
      );
  }
}
