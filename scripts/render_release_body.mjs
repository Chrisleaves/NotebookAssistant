#!/usr/bin/env node
/**
 * Generate curated GitHub Release Markdown from src/frontend/src/lib/releaseNotes.ts.
 * Keeps in-app release notes and GitHub Releases 100% in sync from a single source of truth.
 *
 * Usage:
 *   node scripts/render_release_body.mjs --tag v1.1.0 --exe-name NotebookAssistant_1.1.0_x64-setup.exe --sha256 <64-hex> [--output release_notes.md]
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const RELEASE_NOTES_TS = path.join(REPO_ROOT, 'src', 'frontend', 'src', 'lib', 'releaseNotes.ts');

function parseArgs(argv) {
  const args = {
    tag: '',
    exeName: '',
    sha256: '',
    output: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1] ?? '';
    if (k === '--tag') {
      args.tag = v;
      i += 1;
    } else if (k === '--exe-name') {
      args.exeName = v;
      i += 1;
    } else if (k === '--sha256') {
      args.sha256 = v;
      i += 1;
    } else if (k === '--output') {
      args.output = v;
      i += 1;
    }
  }
  return args;
}

function normalizeTag(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return /^v/i.test(trimmed) ? `v${trimmed.slice(1)}` : `v${trimmed}`;
}

function extractReleaseNotesArray(tsSource) {
  const marker = 'export const APP_RELEASE_NOTES';
  const startMarkerIdx = tsSource.indexOf(marker);
  if (startMarkerIdx === -1) {
    throw new Error('Could not find APP_RELEASE_NOTES in releaseNotes.ts');
  }
  const eqIdx = tsSource.indexOf('=', startMarkerIdx);
  const openBracketIdx = tsSource.indexOf('[', eqIdx);
  if (eqIdx === -1 || openBracketIdx === -1) {
    throw new Error('Malformed APP_RELEASE_NOTES declaration in releaseNotes.ts');
  }

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  let endBracketIdx = -1;

  for (let i = openBracketIdx; i < tsSource.length; i += 1) {
    const ch = tsSource[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && (inSingle || inDouble || inTemplate)) {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;

    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        endBracketIdx = i;
        break;
      }
    }
  }

  if (endBracketIdx === -1) {
    throw new Error('Unterminated APP_RELEASE_NOTES array literal in releaseNotes.ts');
  }

  const literal = tsSource.slice(openBracketIdx, endBracketIdx + 1);
  const sandbox = Object.create(null);
  const parsed = vm.runInNewContext(`(${literal})`, sandbox, { timeout: 1000 });
  if (!Array.isArray(parsed)) {
    throw new Error('APP_RELEASE_NOTES did not evaluate to an array');
  }
  return parsed;
}

const CATEGORY_TITLES = {
  新增: '### ✨ 新增',
  优化: '### 🚀 优化',
  修复: '### 🐛 修复',
};

function renderMarkdown({ tag, entry, exeName, sha256 }) {
  const lines = [];

  if (entry) {
    const headline = entry.headline ? ` — ${entry.headline}` : '';
    lines.push(`## ${entry.version}${headline}`);
    lines.push('');

    if (Array.isArray(entry.sections) && entry.sections.length > 0) {
      for (const sec of entry.sections) {
        const items = Array.isArray(sec.items) ? sec.items.filter(Boolean) : [];
        if (items.length === 0) continue;
        lines.push(CATEGORY_TITLES[sec.category] || `### ${sec.category}`);
        for (const item of items) {
          lines.push(`- ${item}`);
        }
        lines.push('');
      }
    } else if (Array.isArray(entry.briefHighlights) && entry.briefHighlights.length > 0) {
      lines.push('### 更新亮点');
      for (const item of entry.briefHighlights) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  } else if (tag) {
    lines.push(`## ${tag}`);
    lines.push('');
  }

  const resolvedExe = exeName || `NotebookAssistant_${tag.replace(/^v/i, '')}_x64-setup.exe`;
  lines.push('### 📦 Windows 独立安装包（免 Python / 免 Rust 环境）');
  lines.push(
    `- 下载 \`${resolvedExe}\` 双击安装，支持自定义安装目录、可选桌面快捷方式与内置卸载程序（\`uninstall.exe\`）。`
  );
  lines.push('- 支持应用内静默下载更新与最近 5 个历史版本一键回退。');

  if (sha256) {
    lines.push('');
    lines.push(`\`SHA256: ${sha256.trim().toLowerCase()}\``);
  }

  return `${lines.join('\n').trim()}\n`;
}

const args = parseArgs(process.argv.slice(2));
const normalizedTag = normalizeTag(args.tag);
if (!normalizedTag) {
  console.error('Missing required --tag argument (e.g. --tag v1.1.0)');
  process.exit(1);
}

const tsSource = fs.readFileSync(RELEASE_NOTES_TS, 'utf8');
const entries = extractReleaseNotesArray(tsSource);
const matched = entries.find((e) => normalizeTag(e.version) === normalizedTag) || null;
const markdown = renderMarkdown({
  tag: normalizedTag,
  entry: matched,
  exeName: args.exeName,
  sha256: args.sha256,
});

if (args.output) {
  fs.writeFileSync(path.resolve(args.output), markdown, 'utf8');
} else {
  process.stdout.write(markdown);
}
