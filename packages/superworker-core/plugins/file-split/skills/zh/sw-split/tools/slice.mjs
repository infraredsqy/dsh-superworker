#!/usr/bin/env node
// split 的切分脚手架：按行段把源文件切成子目录里的多个新文件。
// 源文件只读不改；没被任何 range 认领的行留在原文件（部分拆分即天然支持）。
//
// 用法：
//   node slice.mjs --source <源文件> --plan <plan.json> [--dry-run]
//
// plan 格式：
//   {
//     "outDir": "play",                 // 必填，产物子目录，相对源文件所在目录，自动创建
//     "parts": [
//       {
//         "range": [41, 210],           // 必填，1-based 闭区间
//         "file": "parser.mjs",         // 必填，相对 outDir，一个文件只吃一个 range
//         "header": "import { x } from './y.mjs';"  // 可选，字符串或字符串数组，写在产物开头
//       }
//     ]
//   }

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

function fail(msg) {
  console.error(`slice: ${msg}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') { args.dryRun = true; continue; }
    if (argv[i] === '--source' || argv[i] === '--plan') {
      const value = argv[++i];
      if (!value) fail(`${argv[i - 1]} 缺值`);
      args[argv[i - 1].slice(2)] = value;
      continue;
    }
    fail(`未知参数 ${argv[i]}`);
  }
  if (!args.source) fail('缺 --source <源文件>');
  if (!args.plan) fail('缺 --plan <plan.json>');
  return args;
}

function checkRelPath(path, what) {
  if (typeof path !== 'string' || path.length === 0) fail(`${what} 必须是非空字符串`);
  if (isAbsolute(path)) fail(`${what} 不允许绝对路径：${path}`);
  if (path.split(/[\\/]/).includes('..')) fail(`${what} 不允许 ..：${path}`);
}

function headerLines(header) {
  if (header == null) return [];
  const list = Array.isArray(header) ? header : [header];
  return list.flatMap((line) => String(line).split(/\r?\n/));
}

const args = parseArgs(process.argv.slice(2));
const sourcePath = resolve(args.source);
const planPath = resolve(args.plan);

let raw;
try { raw = readFileSync(sourcePath, 'utf8'); } catch { fail(`读不到源文件 ${sourcePath}`); }
let plan;
try { plan = JSON.parse(readFileSync(planPath, 'utf8')); } catch { fail(`读不出 plan JSON ${planPath}`); }

checkRelPath(plan.outDir, 'plan.outDir');
if (!Array.isArray(plan.parts) || plan.parts.length === 0) fail('plan.parts 必须是非空数组');

const eol = raw.includes('\r\n') ? '\r\n' : '\n';
const lines = raw.split(/\r?\n/);
const lineCount = raw.endsWith('\n') ? lines.length - 1 : lines.length;

const parts = plan.parts.map((p, i) => {
  const label = `parts[${i}]`;
  if (!Array.isArray(p.range) || p.range.length !== 2) fail(`${label}.range 必须是 [起, 止]`);
  const [a, b] = p.range;
  if (!Number.isInteger(a) || !Number.isInteger(b)) fail(`${label}.range 必须是整数：[${a}, ${b}]`);
  if (a < 1 || a > b || b > lineCount) fail(`${label}.range 越界：[${a}, ${b}]，源文件共 ${lineCount} 行`);
  checkRelPath(p.file, `${label}.file`);
  return { a, b, file: p.file, header: headerLines(p.header), label };
});

parts.sort((x, y) => x.a - y.a);
for (let i = 1; i < parts.length; i++) {
  if (parts[i].a <= parts[i - 1].b) {
    fail(`range 重叠：${parts[i - 1].label} [${parts[i - 1].a}, ${parts[i - 1].b}] 与 ${parts[i].label} [${parts[i].a}, ${parts[i].b}]`);
  }
}
// Windows / macOS 文件系统不区分大小写：重名判定按小写归一比较，Parser.mjs 与 parser.mjs 算同一目标。
const seen = new Set();
for (const p of parts) {
  const key = p.file.toLowerCase();
  if (seen.has(key)) fail(`目标文件重复：${p.file}（一个文件只吃一个 range，要拆两段就先切后并）`);
  seen.add(key);
}

const outRoot = join(dirname(sourcePath), plan.outDir);
if (!args.dryRun) mkdirSync(outRoot, { recursive: true });

let claimed = 0;
const rows = [];
for (const p of parts) {
  const body = [...p.header, ...lines.slice(p.a - 1, p.b)];
  const target = join(outRoot, p.file);
  rows.push({ file: p.file, range: `[${p.a}, ${p.b}]`, lines: body.length });
  claimed += p.b - p.a + 1;
  if (!args.dryRun) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body.join(eol) + eol);
  }
}

console.log(`slice ${args.dryRun ? 'dry-run（未写盘）' : '已写出'}：${parts.length} 个产物 → ${outRoot}`);
for (const r of rows) console.log(`  ${r.file.padEnd(32)}${r.range.padEnd(14)}${r.lines} 行`);
console.log(`  留在原文件：${lineCount - claimed} 行（源文件共 ${lineCount} 行）`);
