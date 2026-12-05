// excel/ 폴더의 .xlsx 파일을 표 형태(TSV)로 뽑아주는 스크립트.
// Claude Code가 엑셀 계획표를 읽어서 src/data/trips.data.json 에 반영할 때 씁니다.
//
// 실행:
//   npm run read:excel                     # excel/ 안의 모든 .xlsx 를 읽음
//   npm run read:excel -- excel/내파일.xlsx  # 특정 파일만
//   npm run read:excel -- --json           # TSV 대신 JSON 으로 출력
//
// 외부 패키지 없이 동작합니다. (.xlsx = ZIP + XML 이라 zlib 으로 직접 풉니다)
// 구버전 .xls 는 못 읽습니다 → 엑셀에서 "다른 이름으로 저장 → .xlsx" 해주세요.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";

/* ---------------------------------------------- ZIP 풀기 */

function readZip(buf) {
  // 뒤에서부터 EOCD(End Of Central Directory) 시그니처를 찾습니다.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 0xffff; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP 구조를 찾지 못했습니다. .xlsx 파일이 맞는지 확인해주세요.");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();

  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break; // 중앙 디렉터리 엔트리
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const fnLen = buf.readUInt16LE(p + 28);
    const exLen = buf.readUInt16LE(p + 30);
    const cmLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + fnLen);

    // 실제 데이터 위치는 로컬 헤더를 한 번 더 봐야 압니다.
    const lfnLen = buf.readUInt16LE(localOffset + 26);
    const lexLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lfnLen + lexLen;
    const raw = buf.subarray(start, start + compSize);
    files.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw));

    p += 46 + fnLen + exLen + cmLen;
  }
  return files;
}

/* ---------------------------------------------- XML 유틸 */

const unescapeXml = (s) =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const textOf = (xml) =>
  [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join("");

/** "AB" → 27 (0-based 열 번호) */
const colIndex = (letters) => {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/* ---------------------------------------------- 공유 문자열 / 서식 */

function parseSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  for (const m of xml.matchAll(/<si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/si>)/g)) {
    // 일본어 후리가나(rPh)는 본문이 아니라 읽기 정보라서 버립니다.
    out.push(m[1] ? textOf(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, "")) : "");
  }
  return out;
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 22]);
const BUILTIN_TIME = new Set([18, 19, 20, 21, 45, 46, 47]);

/** 셀 스타일 번호 → "date" | "time" | "datetime" | null */
function parseStyles(xml) {
  const kinds = [];
  if (!xml) return kinds;

  const custom = new Map();
  for (const m of xml.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/g)) {
    custom.set(Number(m[1]), unescapeXml(m[2]));
  }

  const cellXfs = xml.match(/<cellXfs[\s\S]*?<\/cellXfs>/)?.[0] ?? "";
  for (const m of cellXfs.matchAll(/<xf\b[^>]*>/g)) {
    const id = Number(m[0].match(/numFmtId="(\d+)"/)?.[1] ?? 0);
    const code = custom.get(id);
    if (code) {
      // [빨강], "원" 같은 장식은 지우고 날짜/시간 기호만 봅니다.
      const bare = code.replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"/g, "");
      const hasTime = /[hs]/i.test(bare) || /AM\/PM/i.test(bare);
      // 엑셀에서 m 은 "월"이기도 하고 "분"이기도 합니다("hh:mm").
      // h/s 가 같이 있으면 분으로 보고, 날짜 판정에서는 y/d 만 믿습니다.
      const hasDate = /[yd]/i.test(bare) || (/m/i.test(bare) && !hasTime);
      kinds.push(hasDate && hasTime ? "datetime" : hasDate ? "date" : hasTime ? "time" : null);
    } else if (id === 22) kinds.push("datetime");
    else if (BUILTIN_DATE.has(id)) kinds.push("date");
    else if (BUILTIN_TIME.has(id)) kinds.push("time");
    else kinds.push(null);
  }
  return kinds;
}

/** 엑셀 날짜/시간 일련번호를 사람이 읽는 문자열로 (1900 날짜 체계) */
function formatSerial(n, kind) {
  const days = Math.floor(n);
  const ms = Math.round((n - days) * 86400 * 1000);
  const d = new Date(Date.UTC(1899, 11, 30) + days * 86400000 + ms);
  const pad = (x) => String(x).padStart(2, "0");
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const sec = d.getUTCSeconds();
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${sec ? `:${pad(sec)}` : ""}`;
  if (kind === "date") return date;
  if (kind === "time") return time;
  return `${date} ${time}`;
}

/* ---------------------------------------------- 시트 파싱 */

function parseSheet(xml, shared, styleKinds) {
  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowNo = Number(rm[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1);
    const cells = [];

    for (const cm of (rm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const inner = cm[2] ?? "";
      const ref = attrs.match(/\br="([A-Z]+)\d+"/)?.[1];
      const col = ref ? colIndex(ref) : cells.length;
      const type = attrs.match(/\bt="(\w+)"/)?.[1];
      const style = Number(attrs.match(/\bs="(\d+)"/)?.[1] ?? -1);

      let value = "";
      if (type === "inlineStr") {
        value = textOf(inner);
      } else {
        const raw = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        if (raw === undefined) value = "";
        else if (type === "s") value = shared[Number(raw)] ?? "";
        else if (type === "str" || type === "e") value = unescapeXml(raw);
        else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
        else {
          const kind = styleKinds[style];
          const num = Number(raw);
          value = kind && Number.isFinite(num) ? formatSerial(num, kind) : unescapeXml(raw);
        }
      }
      cells[col] = value;
    }

    rows[rowNo - 1] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? "");
  }
  return Array.from({ length: rows.length }, (_, i) => rows[i] ?? []);
}

function readWorkbook(path) {
  const files = readZip(readFileSync(path));
  const str = (name) => (files.has(name) ? files.get(name).toString("utf8") : "");

  const shared = parseSharedStrings(str("xl/sharedStrings.xml"));
  const styleKinds = parseStyles(str("xl/styles.xml"));

  // rId → 시트 파일 경로
  const rels = new Map();
  for (const m of str("xl/_rels/workbook.xml.rels").matchAll(
    /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g,
  )) {
    rels.set(m[1], m[2].replace(/^\/?xl\//, "").replace(/^\.\//, ""));
  }

  const sheets = [];
  for (const m of str("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)) {
    const name = unescapeXml(m[0].match(/name="([^"]*)"/)?.[1] ?? `sheet${sheets.length + 1}`);
    const rid = m[0].match(/r:id="([^"]+)"/)?.[1];
    const target = (rid && rels.get(rid)) || `worksheets/sheet${sheets.length + 1}.xml`;
    const xml = str(`xl/${target}`);
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, shared, styleKinds) });
  }
  return sheets;
}

/* ---------------------------------------------- 출력 */

const args = process.argv.slice(2);
const asJson = args.includes("--json");
let targets = args.filter((a) => !a.startsWith("--"));

if (targets.length === 0) {
  const dir = fileURLToPath(new URL("../excel/", import.meta.url));
  try {
    targets = readdirSync(dir)
      .filter((f) => /\.xlsx?$|\.xlsm$/i.test(f) && !f.startsWith("~$"))
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs); // 최근 수정 순
  } catch {
    targets = [];
  }
}

if (targets.length === 0) {
  console.log("excel/ 폴더에 .xlsx 파일이 없습니다. 엑셀 파일을 넣고 다시 실행해주세요.");
  process.exit(0);
}

const result = [];
for (const path of targets) {
  if (/\.xls$/i.test(path)) {
    console.log(`⚠ ${path} 는 구버전 .xls 입니다. 엑셀에서 .xlsx 로 저장해주세요.`);
    continue;
  }
  let sheets;
  try {
    sheets = readWorkbook(path);
  } catch (e) {
    console.log(`⚠ ${path} 를 읽지 못했습니다: ${e.message}`);
    continue;
  }
  result.push({ file: path, sheets });

  if (asJson) continue;
  console.log(`\n=== ${path} ===`);
  for (const sheet of sheets) {
    // 맨 아래 빈 줄은 잘라내고 보여줍니다.
    let last = sheet.rows.length;
    while (last > 0 && sheet.rows[last - 1].every((c) => !String(c).trim())) last--;
    console.log(`\n--- [시트] ${sheet.name} (${last}행) ---`);
    sheet.rows.slice(0, last).forEach((row, i) => {
      console.log(`${String(i + 1).padStart(3)} | ${row.map((c) => String(c).replace(/\s*\n\s*/g, " ⏎ ")).join("\t")}`);
    });
  }
}

if (asJson) console.log(JSON.stringify(result, null, 2));
