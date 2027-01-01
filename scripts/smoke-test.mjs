import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const baseUrl = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const envFile = existsSync(".env") ? readFileSync(".env", "utf8") : "";
const clientId =
  process.env.NEXT_PUBLIC_TINA_CLIENT_ID ??
  envFile.match(/^NEXT_PUBLIC_TINA_CLIENT_ID=(.+)$/m)?.[1];

if (!clientId) {
  throw new Error(
    "NEXT_PUBLIC_TINA_CLIENT_ID is not configured; Tina admin login cannot be verified.",
  );
}

const serveOut = existsSync("out");

// Auto-start preview server if port 3000 is not running
let serverProcess = null;
try {
  await fetch(`${baseUrl}/`);
} catch {
  console.log(`No active server detected at ${baseUrl}. Starting local server for smoke tests...`);
  const serveOut = existsSync("out");
  serverProcess = spawn(
    "npx",
    serveOut ? ["serve", "out", "-p", "3000"] : ["next", "dev", "-p", "3000"],
    { stdio: "inherit" }
  );
  let ready = false;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const res = await fetch(`${baseUrl}/`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {}
  }

  if (!ready) {
    if (serverProcess) serverProcess.kill();
    throw new Error(`Failed to start local server at ${baseUrl} for smoke tests.`);
  }
}

function escapeAttribute(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function check(path, expectedText) {
  const response = await fetch(`${baseUrl}${path}`);
  const body = await response.text();

  if (!response.ok) {
    throw new Error(`${path} returned HTTP ${response.status}`);
  }
  for (const text of expectedText) {
    if (!body.includes(text)) {
      throw new Error(`${path} did not contain expected text: ${text}`);
    }
  }
  return body;
}

try {
  const landing = await check("/", [
    "Read a text or work on its glosses.",
    "/read/ohthere",
    "/edit/ohthere",
  ]);
  const cardCount = [...landing.matchAll(/class="workspace-choice-card"/gu)].length;
  if (cardCount < 1) {
    throw new Error(`Expected at least 1 text on the landing page, found ${cardCount}.`);
  }

  const reader = await check("/read/ohthere", [
    "The voyages of Ohthere and Wulfstan",
    "Ohthere",
    "Ohthere said to his lord, King Alfred",
  ]);

  const sourceLines = [...reader.matchAll(/<div class="old-english"([^>]*)>/gu)];
  if (
    sourceLines.length === 0 ||
    sourceLines.some(
      ([, attributes]) =>
        !attributes.includes('role="group"') ||
        !attributes.includes('aria-label="Source gloss line"'),
    )
  ) {
    throw new Error("Every source gloss line must be a labelled group.");
  }

  const ohthere = JSON.parse(readFileSync("content/texts/ohthere.json", "utf8"));
  const generalNotes = ohthere.sentences
    .flatMap((sentence) => sentence.notes ?? [])
    .filter((note) => note.targetWordIndex == null);
  const noteButtons = [...reader.matchAll(/<button\b[^>]*title="\[[^\]]*\][^"]*"[^>]*>/gu)].map(
    (match) => match[0],
  );
  if (noteButtons.length !== generalNotes.length) {
    throw new Error(`Expected ${generalNotes.length} note buttons, found ${noteButtons.length}.`);
  }
  for (const note of generalNotes) {
    const label = escapeAttribute(`Footnote ${note.marker || "fn"}: ${note.text}`);
    const button = noteButtons.find((candidate) => candidate.includes(`aria-label="${label}"`));
    if (!button) {
      throw new Error(`Note ${note.id} does not have the accessible name: ${label}`);
    }
    if (!button.includes("color:var(--accent)")) {
      throw new Error(`Note ${note.id} does not use the accent theme token.`);
    }
  }

  await check("/read/beowulf-prologue", [
    "Beowulf: Prologue (Lines 1–11)",
    "Hwæt!",
    "Gār-Den-a",
    "Listen! We of the Spear-Danes in days of yore,",
  ]);
  await check("/read/caedmon-hymn", [
    "Cædmon's Hymn",
    "Nū",
    "sċul-on",
    "Guardian of the kingdom of heaven",
  ]);
  await check("/read/the-wanderer", [
    "The Wanderer (Opening)",
    "Oft",
    "ānhaga",
    "Often the solitary one awaits mercy",
  ]);
  if (reader.includes("Edit this text") || reader.includes("Editorial &amp; CMS Tools")) {
    throw new Error("The reader must not contain editing or CMS controls.");
  }
  if (reader.includes("Hear word")) {
    throw new Error("The unreliable browser speech control should not appear in the reader.");
  }

  const editorOhthere = await check("/edit/ohthere", [
    "Editing workspace",
    "Live preview",
    "Source form",
    "Explanation",
    "Export JSON",
    "Export LaTeX",
    "Save draft",
  ]);
  if (editorOhthere.includes("Tina Admin ↗")) {
    throw new Error("The editor header should not contain a redundant Tina Admin button.");
  }

  await check("/edit/caedmon-hymn", [
    "Editing workspace",
    "Live preview",
    "Cædmon's Hymn",
  ]);
  await check("/edit/the-wanderer", [
    "Editing workspace",
    "Live preview",
    "The Wanderer (Opening)",
  ]);
  await check("/read/ohthere", ["The voyages of Ohthere and Wulfstan"]);
  await check("/docs", ["Documentation &amp; Reference Guides", "Leipzig"]);
  await check("/articles", ["Philology &amp; Digital Humanities Journal", "Philological Essays &amp; Platform Updates"]);
  await check("/articles/welcome", ["Welcome to the Glossy Philology Journal", "Digital Interlinear Annotation &amp; Manuscript Studies"]);
  await check("/edit/new", ["Gloss a New Old English Text"]);
  await check("/admin", ["Tina"]);
  if (serveOut) {
    await check("/admin/index.html", ["Tina"]);
  }

  await check("/", [
    "Old English Corpus &amp; Editions",
    "Developed by",
    "Ariel Anders",
    "Tyler Lemon",
    "https://arii.github.io/consulting/",
    "https://sites.google.com/view/tyler-lemon",
  ]);

  await check("/about", [
    "About the Project",
    "Glossy · Digital Interlinear Philology",
    "Ariel Anders",
    "Tyler Lemon",
    "MIT License",
  ]);
  await check("/privacy", ["Privacy Policy", "Information We Do Not Collect"]);
  await check("/attribution", [
    "Scholarly Attribution &amp; Citation",
    "Digital Platform Creator",
    "Linguistic Subject Matter Expert",
    "Historical Date &amp; Dialect",
    "Source Edition",
    "Collaborative Development &amp; Standards",
    "Cite This Edition",
    "Ariel Anders",
    "Tyler Lemon",
  ]);

  // 404 Not Found Page check
  const notFoundRes = await fetch(`${baseUrl}/non-existent-page`);
  const notFoundHtml = await notFoundRes.text();
  if (!notFoundHtml.includes("404 - Not Found") || !notFoundHtml.includes("Return to Glossy Home")) {
    throw new Error("404 page should render '404 - Not Found' and 'Return to Glossy Home'");
  }

  console.log(
    `Smoke test passed for landing, all 4 corpus texts, editor (without redundant tina admin button), docs, about, privacy, ingestion, 404, and Tina CMS admin dashboard at ${baseUrl}.`,
  );
} finally {
  if (serverProcess) {
    serverProcess.kill();
  }
}
