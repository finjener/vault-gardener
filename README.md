# Vault Gardener

A comprehensive Obsidian plugin for automatic note organization, attachment management, and vault hygiene.

## Features

### 🏷️ Auto-Tagging
Automatically generate tags and aliases from note titles.
- Extracts title from H1 heading or filename
- Splits multi-word titles into individual tags
- Adds date-based tags (year, month, day combinations)
- Smart tag merging that preserves manual tags
- Turkish and Cyrillic transliteration support

### 📎 Attachment Management
Complete control over how attachments are organized.
- **Dynamic folder paths**: Use tokens like `${slug}`, `${date:FORMAT}`
- **Custom naming**: Template-based attachment filenames
- **PNG to JPEG conversion**: Automatic conversion with quality control
- **Duplicate handling**: Configurable separator for duplicate names
- **Path filtering**: Include/exclude paths via patterns or regex

### 🗑️ Orphan Sweep
Find and clean up unused attachments.
- **Vault-wide sweep**: Scan entire vault for orphan attachments
- **Per-note sweep**: Clean orphans for the active note only
- **Canvas protection**: Preserves images used in canvas files
- **Dry run mode**: Preview what would be deleted
- **Excluded folders**: Protect specific folders from cleanup

### 📁 Asset Folder Management
Keep attachment folders synchronized with note names.
- Renames `{slug}_assets` folders when notes are renamed
- Automatically updates all links after folder rename
- Bulk rename all asset folders in vault

### ✨ Note Tidying
Automatic formatting standardization.
- YAML frontmatter cleanup (spacing, blank lines)
- Trailing whitespace removal
- Blank line normalization
- Bullet point standardization (`*` → `-`)
- Heading spacing fixes
- Automatic timestamps (`created`, `modified`)

### 🔒 Safe Filename Linting
Ensure filenames are compatible across all systems.
- Removes/replaces unsafe characters: `[ ] # ^ | : * ? " < >`
- Single file or bulk vault linting

---

## Ribbon Icons

| Icon | Action |
|------|--------|
| 🏷️ Tag | Auto-tag active note |
| 🔄 Folder-sync | Reorganize attachments for active note |
| 🗑️ Trash | Sweep orphan attachments for active note |

---

## Commands

All commands are available via the Command Palette (Ctrl/Cmd + P).

### Auto-Tagging
| Command | Description |
|---------|-------------|
| `Auto-tag ALL notes` | Process entire vault with batching |
| `Auto-generate tags and aliases for active note` | Process current note |

### Orphan Sweep
| Command | Description |
|---------|-------------|
| `Vault Gardener: Sweep orphan attachments to .trash/ (ALL notes)` | Vault-wide orphan cleanup |
| `Vault Gardener: Sweep orphan attachments for current note to .trash/` | Single note cleanup |

### Asset Folder Management
| Command | Description |
|---------|-------------|
| `Vault Gardener: Fix asset folder name for current note` | Rename folder to match note |
| `Vault Gardener: Fix asset folder names for ALL notes` | Bulk rename all folders |

### Attachment Collection
| Command | Description |
|---------|-------------|
| `Vault Gardener: Collect attachments for current note` | Move linked attachments to note's folder |
| `Vault Gardener: Collect attachments in current folder` | Process all notes in folder |
| `Vault Gardener: Collect attachments in entire vault` | Vault-wide collection |

### Reorganization
| Command | Description |
|---------|-------------|
| `Reorganize attachments for current note` | Full reorganization (folder + files + collect) |
| `Reorganize attachments for ALL notes` | Vault-wide reorganization |

### Filename Linting
| Command | Description |
|---------|-------------|
| `Lint filename for active note` | Fix unsafe characters in current file |
| `Lint all filenames in the vault` | Bulk lint all files (with confirmation) |

---

## Context Menu

Right-click a folder in the file explorer to access:
- **Collect attachments in folder**: Process all markdown files in the selected folder

---

## Settings

### Attachment Path Settings
- **Folder path**: Template for attachment folder (e.g., `./${slug}_assets`)
- **File name**: Template for attachment names (e.g., `${slug}-${date:YYYYMMDDHHmmssSSS}`)
- **Markdown URL format**: Custom link format

### PNG to JPEG Conversion
- **Enable/Disable**: Toggle automatic conversion
- **Quality**: 10-100% quality slider

### Reorganization Options
- **Rename attachment folder**: Auto-rename folders on reorganize
- **Rename attachment files**: Apply naming template to existing files
- **Rename collected attachments**: Rename when collecting

### Path Filtering
- **Include paths**: Only process matching paths
- **Exclude paths**: Skip matching paths
- **Exclude from collection**: Paths to skip when collecting

### Safe Filename
- **Enable/Disable**: Toggle filename linting
- **Replacement character**: Character to replace unsafe chars (default: `-`)

### Note Tidying
- **Enable tidy**: Toggle automatic formatting
- **Enable timestamp**: Add/update created/modified dates

### Safety Features
- **Dry run mode**: Preview changes without executing
- **Excluded folders**: Protect folders from operations

---

## Token Reference

Use these tokens in folder/file templates:

| Token | Description |
|-------|-------------|
| `${slug}` | Slugified note title |
| `${date:FORMAT}` | Date with moment.js format |
| `${name}` | Original filename |
| `${basename}` | Filename without extension |
| `${noteFileName}` | Parent note's filename |

### Custom Tokens
Define custom JavaScript tokens in settings for advanced use cases.

---

## Tips

1. **Start with Dry Run**: Enable dry run mode when testing new settings
2. **Backup First**: Always backup before bulk operations
3. **Excluded Folders**: Add `Templates/` to excluded folders
4. **Canvas Files**: Canvas-linked images are automatically protected from orphan sweep
5. **Mobile Support**: Works with Obsidian mobile via Capacitor integration

