import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  buildSampleDocx,
  buildSampleXlsx,
  buildZipArchive,
  parseDocxQuestions,
  parseXlsxQuestions,
} from "../lib/office.ts";

test("parses generated sample Word (.docx) using asterisk, Answer line, and underline/red formatting", () => {
  const docx = buildSampleDocx();
  const result = parseDocxQuestions(docx);
  assert.equal(result.format, "docx");
  assert.equal(result.questions.length, 3);
  assert.equal(result.questions[0].correct_index, 0);
  assert.equal(result.questions[1].correct_index, 1);
  assert.equal(result.questions[2].correct_index, 0);
  assert.match(result.questions[2].text, /FLAG_SECURE|chụp và quay màn hình/i);
});

test("parses Word table exams and Excel (.xlsx) exams with Vietnamese headers", () => {
  const xlsx = buildSampleXlsx();
  const parsed = parseXlsxQuestions(xlsx);
  assert.equal(parsed.format, "xlsx");
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].correct_index, 0);
  assert.equal(parsed.questions[1].correct_index, 1);

  const tableXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl>' +
    "<w:tr><w:tc><w:p><w:r><w:t>Câu hỏi</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Đáp án</w:t></w:r></w:p></w:tc></w:tr>" +
    "<w:tr><w:tc><w:p><w:r><w:t>Ed25519 dùng để làm gì?</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Ký số</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Nén ảnh</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr>" +
    "</w:tbl></w:body></w:document>";
  const tableDocx = buildZipArchive([{ name: "word/document.xml", content: tableXml }]);
  const tableParsed = parseDocxQuestions(tableDocx);
  assert.equal(tableParsed.questions.length, 1);
  assert.equal(tableParsed.questions[0].correct_index, 0);
});

test("rejects non-ZIP files, VBA macros, path traversal, XXE payloads, and Zip Bombs", () => {
  // 1. Legacy OLE2 .doc magic bytes rejected
  assert.throws(
    () => parseDocxQuestions(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, ...new Array(64).fill(0)])),
    /Chữ ký tệp không hợp lệ/,
  );

  // 2. Macro vbaProject.bin rejected
  const macroDocx = buildZipArchive([
    { name: "word/document.xml", content: "<w:document/>" },
    { name: "word/vbaProject.bin", content: "macro" },
  ]);
  assert.throws(() => parseDocxQuestions(macroDocx), /Macro \(VBA\)/);

  // 3. Path traversal rejected
  const traversalZip = buildZipArchive([{ name: "../etc/passwd", content: "root:x:0:0" }]);
  assert.throws(() => parseDocxQuestions(traversalZip), /Path Traversal/);

  // 4. XXE DOCTYPE/ENTITY rejected
  const xxeXml =
    '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><w:document><w:body><w:p><w:r><w:t>&xxe;</w:t></w:r></w:p></w:body></w:document>';
  const xxeDocx = buildZipArchive([{ name: "word/document.xml", content: xxeXml }]);
  assert.throws(() => parseDocxQuestions(xxeDocx), /XXE/);

  // 5. Zip Bomb (>2MB decompressed XML from tiny compressed payload) rejected
  const hugeXml = Buffer.from("<w:document>" + "A".repeat(3_000_000) + "</w:document>", "utf8");
  const compressed = deflateRawSync(hugeXml);
  const nameBuf = Buffer.from("word/document.xml", "utf8");
  const local = Buffer.alloc(30 + nameBuf.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(hugeXml.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(local, 30);
  const central = Buffer.alloc(46 + nameBuf.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(hugeXml.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  nameBuf.copy(central, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(local.length + compressed.length, 16);
  const zipBomb = Buffer.concat([local, compressed, central, eocd]);
  assert.throws(() => parseDocxQuestions(zipBomb), /Zip Bomb/);
});
