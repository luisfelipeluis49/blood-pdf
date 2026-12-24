// Mistakes a newcomer makes: each is refused with a message that names what is wrong, never done silently.
import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, pdf } from "../js/mod.js";

const refused = (promise, message) => assert.rejects(promise, { name: "TypeError", message });

test("options of the wrong kind are refused before anything is rendered", async () => {
  await refused(pdf("x", "A4"), /options has to be an object/);
  for (const [o, message] of [
    [{ encryption: "secret" }, /"encryption" cannot be/],
    [{ encryption: true }, /"encryption" cannot be/],
    [{ metadata: "My Title" }, /"metadata" cannot be/],
    [{ assets: 123 }, /"assets" cannot be/],
    [{ assets: "https://example.com" }, /"assets" cannot be/],
    [{ scale: "1" }, /"scale" cannot be/],
    [{ scale: true }, /"scale" cannot be/],
    [{ displayHeaderFooter: true, headerTemplate: 123 }, /"headerTemplate" cannot be/],
    [{ fonts: "Arial" }, /"fonts" cannot be/],
    [{ fonts: [{ family: "F" }] }, /font F has to be a string/],
    [{ onWarning: "console" }, /"onWarning" cannot be/],
    [{ path: 123 }, /"path" cannot be/],
    [{ attachments: { name: "a" } }, /"attachments" cannot be/],
    [{ sign: "key" }, /"sign" cannot be/],
    [{ width: [500] }, /"width" cannot be/],
  ]) await refused(pdf("x", { tagged: false, ...o }), message);
  // Unknown options are still only a warning, and undefined ones are nothing.
  const seen = [];
  await pdf("x", { tagged: false, colour: "red", scale: undefined, onWarning: (w) => seen.push(w.code) });
  assert.deepEqual(seen, ["unsupported_option"]);
});

test("encryption with a misspelt password is refused rather than written without one", async () => {
  await refused(pdf("x", { tagged: false, encryption: { password: "secret" } }), /"password" is wrong/);
  await refused(pdf("x", { tagged: false, encryption: { userpassword: "secret" } }), /"userpassword" is wrong/);
  // An environment variable that is not set.
  for (const userPassword of [undefined, null, {}, 123]) await refused(pdf("x", { tagged: false, encryption: { userPassword } }), /"userPassword" is wrong/);
  await refused(pdf("x", { tagged: false, encryption: { userPassword: "u", ownerPassword: undefined } }), /"ownerPassword" is wrong/);
});

test("data that is not bytes is refused in attachments and signatures", async () => {
  await refused(pdf("x", { tagged: false, attachments: [{ name: "a.txt", data: 123 }] }), /attachment "a.txt" has to be a string, a Uint8Array/);
  await refused(pdf("x", { tagged: false, attachments: [{ name: "a.txt", data: { length: 3 } }] }), /attachment "a.txt"/);
  for (const sign of [() => null, () => 123]) await refused(pdf("x", { tagged: false, sign }), /what sign returns has to be/);
  const buffer = new TextEncoder().encode("hello").buffer;
  assert.ok((await pdf("x", { tagged: false, attachments: [{ name: "a.txt", data: buffer }] })).length > 0);
});

test("a missing glyph says what to do", async () => {
  const seen = [];
  await pdf("<p>ł</p>", { tagged: false, onWarning: (w) => seen.push(w.message) });
  assert.ok(seen.some((m) => /U\+0142\).*@font-face/.test(m)), seen.join("\n"));
});

test("the Page refuses HTML that is not text or bytes", async () => {
  const page = await (await launch()).newPage();
  await refused(page.setContent(123), /^blood-pdf: /);
  await page.addStyleTag({ url: 123 });
});
