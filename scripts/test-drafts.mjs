import assert from "node:assert/strict";
import {
  BUILT_IN_CORPUS,
  isBuiltInSlug,
  getBuiltInMetadata,
  getBuiltInDocument,
} from "../lib/corpus-registry.ts";
import {
  isWorkspaceSlug,
  getWorkspaceTexts,
  DRAFT_STORAGE_PREFIX,
  writeDraft,
  readDraft,
  listPending,
  listLocalDrafts,
  createLocalDocument,
  deleteLocalDraft,
  getActiveSlug,
  setActiveSlug,
  clearActiveSlug,
  getTinaAuthToken,
  getDraftDivergenceStatus,
  computeDocumentHash,
} from "../lib/local-drafts.ts";
import {
  areDocumentsIdentical,
  formatExportJson,
  findDocumentDifferences,
} from "../lib/canonical-json.ts";
import { computeDraftDiffs } from "../components/draft-diff-modal.tsx";
import {
  textDocumentToEditorDoc,
  editorDocToTextDocument,
  formatAttribution,
} from "../components/gloss-editor.tsx";
import { sanitizeDraftForTinaMutation, commitPendingDraft } from "../lib/tina-sync.ts";

console.log("Running Unified TinaCMS Commit Pipeline & Modern Storage Unit Tests...");

// Test 1: Built-in corpus checks
assert.ok(Array.isArray(BUILT_IN_CORPUS), "BUILT_IN_CORPUS must be an array");
assert.equal(BUILT_IN_CORPUS.length, 4, "BUILT_IN_CORPUS should have 4 core built-in texts");
assert.equal(isBuiltInSlug("ohthere"), true, "ohthere should be recognized as built-in");
assert.equal(isBuiltInSlug("beowulf-prologue"), true, "beowulf-prologue should be recognized as built-in");
assert.equal(isBuiltInSlug("caedmon-hymn"), true, "caedmon-hymn should be recognized as built-in");
assert.equal(isBuiltInSlug("the-wanderer"), true, "the-wanderer should be recognized as built-in");
assert.equal(isBuiltInSlug("non-existent-random-slug"), false, "random slug should not be built-in");

// Test 2: Metadata retrieval
const ohthereMeta = getBuiltInMetadata("ohthere");
assert.ok(ohthereMeta, "ohthere metadata must exist");
assert.equal(ohthereMeta.sentenceCount, 75, "ohthere sentence count must be 75");

// Test 4: Workspace slug checks
assert.equal(isWorkspaceSlug("ohthere"), true, "ohthere must be in workspace");
assert.equal(isWorkspaceSlug("beowulf-prologue"), true, "beowulf-prologue must be in workspace");

// Test 5: getWorkspaceTexts
const defaultTexts = getWorkspaceTexts();
assert.equal(defaultTexts.length, 4, "Default workspace must contain 4 core built-in texts");

// Test 6: sanitizeDraftForTinaMutation unit tests
const editorDoc = {
  textId: "test-text",
  slug: "test-text",
  title: "Test Document Title",
  author: "Test Author",
  language: "Old English",
  sentences: [
    {
      id: "sent-1",
      freeTranslation: "This is a test sentence.",
      tokens: [
        {
          id: "tok-1",
          sourceForm: "Hwæt!",
          sourceGloss: "what!",
          literalTexGloss: "what!",
          lemma: "hwæt",
          pos: "interjection",
          explanation: "interjection / listen!",
          morphemes: [],
        },
      ],
    },
  ],
};

const sanitized = sanitizeDraftForTinaMutation(editorDoc);
assert.equal(sanitized.textId, "test-text", "sanitized textId must match input");
assert.equal(sanitized.slug, "test-text", "sanitized slug must match input");
assert.equal(sanitized.title, "Test Document Title", "sanitized title must match input");
assert.equal(Array.isArray(sanitized.sentences), true, "sanitized sentences must be an array");
const firstSent = sanitized.sentences[0];
assert.equal(firstSent.translation, "This is a test sentence.", "translation must be mapped from freeTranslation");
const firstWord = firstSent.words[0];
assert.equal(firstWord.originalWord, "Hwæt!", "originalWord must be mapped from sourceForm");

// Test 7: Simulated Browser Environment with Typed Outcomes & Edit-after-Commit
const mockStore = new Map();
const dispatchedEvents = [];
global.window = {
  location: { hostname: "example.com" },
  localStorage: {
    getItem: (key) => (mockStore.has(key) ? mockStore.get(key) : null),
    setItem: (key, val) => mockStore.set(key, String(val)),
    removeItem: (key) => mockStore.delete(key),
    clear: () => mockStore.clear(),
    key: (i) => Array.from(mockStore.keys())[i] ?? null,
    get length() {
      return mockStore.size;
    },
  },
  dispatchEvent: (event) => {
    dispatchedEvents.push(event.type);
    return true;
  },
};

// 7a. Test unauthenticated outcome (fail-fast on missing draft)
const unauthRes = await commitPendingDraft("non-existent-draft");
assert.equal(unauthRes.ok, false, "Unstored draft commit must return ok: false");
assert.equal(unauthRes.outcome, "rejected", "Unstored draft must return outcome: rejected");

// Ingest Cædmon's Hymn as a local draft
const caedmonDoc = {
  textId: "caedmon-hymn",
  slug: "caedmon-hymn",
  title: "Cædmon's Hymn (Local Draft)",
  language: "Old English",
  author: "Cædmon",
  sentences: [],
};

dispatchedEvents.length = 0;
writeDraft("caedmon-hymn", caedmonDoc);
assert.ok(dispatchedEvents.includes("glossy:drafts-updated"), "Must dispatch glossy:drafts-updated on writeDraft");
const pending1 = listPending()["caedmon-hymn"];
assert.equal(pending1.synced, false, "Fresh draft must have synced: false");

// Without cms client or token, commitPendingDraft on remote host returns needs-login
const noAuthRes = await commitPendingDraft("caedmon-hymn");
assert.equal(noAuthRes.outcome, "needs-login", "Unauthenticated commit attempt must yield needs-login outcome");

// 7b. Test GraphQL rejection outcome (rejected via CMS client)
const mockErrorCms = {
  api: {
    tina: {
      request: async () => ({
        errors: [{ message: "Schema validation failure: invalid sentence ID" }],
      }),
    },
  },
};

const rejectRes = await commitPendingDraft("caedmon-hymn", { cms: mockErrorCms });
assert.equal(rejectRes.ok, false, "Rejected GraphQL response must return ok: false");
assert.equal(rejectRes.outcome, "rejected", "Rejected GraphQL response must return outcome: rejected");
assert.equal(rejectRes.error, "Schema validation failure: invalid sentence ID");

// 7c. Test Successful Commit outcome (committed via CMS client)
const mockSuccessCms = {
  api: {
    tina: {
      request: async (query, { variables }) => {
        assert.ok(query.includes("mutation UpdateText"), "Mutation query must contain UpdateText");
        assert.equal(variables.relativePath, "caedmon-hymn.json", "relativePath variable must be caedmon-hymn.json");
        return { data: { updateText: { id: "caedmon-hymn", title: "Cædmon's Hymn" } } };
      },
    },
  },
};

const commitRes = await commitPendingDraft("caedmon-hymn", { cms: mockSuccessCms });
assert.equal(commitRes.ok, true, "Successful commit must return ok: true");
assert.equal(commitRes.outcome, "committed", "Successful commit must return outcome: committed");

const pending2 = listPending()["caedmon-hymn"];
assert.equal(pending2.synced, true, "After successful commit, manifest entry must have synced: true");

// 7c-ii. Test Localhost Commit fallback (without cms client object)
global.window.location.hostname = "localhost";
global.fetch = async (url, options) => {
  assert.ok(url.includes("/graphql"), "Must call local GraphQL endpoint");
  const body = JSON.parse(options.body);
  assert.equal(body.variables.relativePath, "caedmon-hymn.json");
  return {
    status: 200,
    json: async () => ({
      data: { updateText: { id: "caedmon-hymn", title: "Cædmon's Hymn" } },
    }),
  };
};
const localRes = await commitPendingDraft("caedmon-hymn");
assert.equal(localRes.ok, true, "Localhost commit must return ok: true");
assert.equal(localRes.outcome, "committed", "Localhost commit must return outcome: committed");
global.window.location.hostname = "example.com";

// 7d. Test Edit-After-Commit scenario
const updatedCaedmonDoc = {
  ...caedmonDoc,
  title: "Cædmon's Hymn (Revised Edition)",
};
writeDraft("caedmon-hymn", updatedCaedmonDoc);

const pending3 = listPending()["caedmon-hymn"];
assert.equal(pending3.synced, false, "Editing a committed document must reset synced to false");

// Test 8: Document Creation, Directory Card Persistence & Event Dispatch
dispatchedEvents.length = 0;
const beowulfRes = createLocalDocument({
  title: "Beowulf: Prologue (Lines 1–11)",
  slug: "beowulf-prologue",
  author: "Anonymous (Nowell Codex)",
  sentences: [
    {
      id: "sent-1",
      translation: "Listen!",
      words: [{ id: "w-1", originalWord: "Hwæt!" }],
    },
  ],
  overwrite: true,
});
assert.equal(beowulfRes.ok, true, "createLocalDocument for beowulf-prologue must succeed");
assert.ok(dispatchedEvents.includes("glossy:drafts-updated"), "Must dispatch glossy:drafts-updated on creation");

// Create a custom text
dispatchedEvents.length = 0;
const customRes = createLocalDocument({
  title: "Battle of Brunanburh",
  slug: "battle-of-brunanburh",
  author: "Old English Poet",
  sentences: [
    {
      id: "sent-1",
      translation: "Here King Athelstan, leader of earls...",
      words: [{ id: "w-1", originalWord: "Hēr" }, { id: "w-2", originalWord: "Æþelstān" }],
    },
  ],
});
assert.equal(customRes.ok, true, "createLocalDocument for custom text must succeed");
assert.equal(isWorkspaceSlug("battle-of-brunanburh"), true, "Custom text must be in workspace");

// Verify listLocalDrafts returns drafts
const allDrafts = listLocalDrafts();
const draftSlugs = allDrafts.map((d) => d.doc.slug);
assert.ok(draftSlugs.includes("beowulf-prologue"), "listLocalDrafts must include beowulf-prologue");
assert.ok(draftSlugs.includes("battle-of-brunanburh"), "listLocalDrafts must include battle-of-brunanburh");

// Verify getWorkspaceTexts includes both drafts
const workspaceTexts = getWorkspaceTexts();
const wsSlugs = workspaceTexts.map((t) => t.slug);
assert.ok(wsSlugs.includes("beowulf-prologue"), "workspace texts must include beowulf-prologue");
assert.ok(wsSlugs.includes("battle-of-brunanburh"), "workspace texts must include battle-of-brunanburh");

// Test deleteLocalDraft dispatches event and removes text
dispatchedEvents.length = 0;
const deleteRes = deleteLocalDraft("battle-of-brunanburh");
assert.equal(deleteRes, true, "deleteLocalDraft must return true");
assert.ok(dispatchedEvents.includes("glossy:drafts-updated"), "deleteLocalDraft must dispatch glossy:drafts-updated");
assert.equal(isWorkspaceSlug("battle-of-brunanburh"), false, "Deleted draft must not be in workspace");

// Test 9: Quota Exceeded Behavior
const originalSetItem = window.localStorage.setItem;
window.localStorage.setItem = () => {
  const err = new Error("QuotaExceededError: DOM Exception 22");
  throw err;
};

const quotaRes = writeDraft("quota-test", {
  textId: "quota-test",
  slug: "quota-test",
  title: "Quota Test",
  author: "Author",
  date: "c. 9th c.",
  source: "Source",
  sourceFile: "source.json",
  language: "Old English",
  status: "draft",
  blocks: [],
  sentences: [],
});
assert.equal(quotaRes.ok, false, "Quota exceeded writeDraft must return ok: false");
assert.equal(quotaRes.reason, "quota", "Quota exceeded writeDraft reason must be quota");
assert.ok(quotaRes.message.includes("quota exceeded"), "Quota exceeded message must inform user");

// Restore mock setItem
window.localStorage.setItem = originalSetItem;

// Test 10: Corrupted JSON Parsing Recovery
mockStore.set(`${DRAFT_STORAGE_PREFIX}corrupt-text`, "INVALID_NON_JSON{{{");
const corruptDraft = readDraft("corrupt-text");
assert.equal(corruptDraft, null, "Corrupted JSON in draft key must safely return null without throwing");

// Test 11: Active Slug Helper Operations
mockStore.clear();
assert.equal(getActiveSlug(), null, "Initial active slug should be null");
setActiveSlug("beowulf");
assert.equal(getActiveSlug(), "beowulf", "getActiveSlug must return set active slug");
clearActiveSlug();
assert.equal(getActiveSlug(), null, "clearActiveSlug must remove active slug");

// Test 12: Tina Auth Token Helper Operations
mockStore.clear();
assert.equal(getTinaAuthToken(), null, "Initial tina auth token should be null");
mockStore.set("tinacms-auth", "mock-jwt-token-12345");
assert.equal(getTinaAuthToken(), "mock-jwt-token-12345", "getTinaAuthToken must retrieve stored token");

// Test 13: Robust Tina Auth Token Sanitization & JSON Parsing
// JSON object with access_token
mockStore.set("tinacms-auth", JSON.stringify({ access_token: "jwt-access-token-999" }));
assert.equal(getTinaAuthToken(), "jwt-access-token-999", "Must extract access_token from JSON object");

// JSON object with id_token
mockStore.set("tinacms-auth", JSON.stringify({ id_token: "jwt-id-token-888" }));
assert.equal(getTinaAuthToken(), "jwt-id-token-888", "Must extract id_token from JSON object");

// Token wrapped in quotes
mockStore.set("tinacms-auth", '"quoted-token-777"');
assert.equal(getTinaAuthToken(), "quoted-token-777", "Must strip wrapping quotes");

// Token with Bearer prefix
mockStore.set("tinacms-auth", "Bearer bearer-prefixed-token-666");
assert.equal(getTinaAuthToken(), "bearer-prefixed-token-666", "Must strip leading Bearer prefix");

// Token with newlines and trailing whitespace
mockStore.set("tinacms-auth", "  \n\r token-with-newlines \t\n  ");
assert.equal(getTinaAuthToken(), "token-with-newlines", "Must strip newlines and carriage returns");

// JSON object with newlines and whitespace
mockStore.set("tinacms-auth", '{\n  "access_token": "json-newline-token"\n}');
assert.equal(getTinaAuthToken(), "json-newline-token", "Must parse formatted JSON and extract clean token");

// Empty JSON object
mockStore.set("tinacms-auth", "{}");
assert.equal(getTinaAuthToken(), null, "Empty JSON object must return null");

// Test 14: Canonical Slug Deduplication in getWorkspaceTexts
mockStore.clear();
writeDraft("ohthere", {
  textId: "ohthere",
  slug: "ohthere",
  title: "The Voyages of Ohthere and Wulfstan",
  language: "Old English",
  author: "Alfred the Great's Circle",
  sentences: [],
});

const deduplicatedWorkspace = getWorkspaceTexts({
  currentSlug: "ohthere",
  allLoadedTexts: [{ slug: "ohthere", title: "The Voyages of Ohthere and Wulfstan" }],
});

const ohthereMatches = deduplicatedWorkspace.filter(
  (t) => t.slug === "ohthere",
);
assert.equal(
  ohthereMatches.length,
  1,
  "Ohthere text must not be duplicated in workspace texts",
);

// Test 15: Deterministic Canonical JSON and Export Formatting
const docA = {
  fileName: "the-wanderer",
  _sys: { filename: "the-wanderer.json" },
  title: "The Wanderer",
  slug: "the-wanderer",
  sentences: [
    {
      id: "s1",
      words: [
        {
          id: "w1",
          originalWord: "Oft",
          analysis: {
            lemma: "oft",
            partOfSpeech: "adverb",
          },
        },
      ],
    },
  ],
};

const docB = {
  slug: "the-wanderer",
  title: "The Wanderer",
  sentences: [
    {
      id: "s1",
      words: [
        {
          id: "w1",
          originalWord: "Oft",
          analysis: {
            partOfSpeech: "adverb",
            lemma: "oft",
            features: undefined,
          },
        },
      ],
    },
  ],
};

assert.equal(
  areDocumentsIdentical(docA, docB),
  true,
  "Documents differing only by fileName, _sys, undefined values, or key ordering must be identical",
);

const exportJson = formatExportJson(docA);
assert.equal(
  exportJson.includes("fileName"),
  false,
  "Exported JSON must omit runtime fileName",
);
assert.equal(
  exportJson.includes("_sys"),
  false,
  "Exported JSON must omit runtime _sys",
);
const parsedExport = JSON.parse(exportJson);
assert.deepEqual(
  Object.keys(parsedExport),
  ["sentences", "slug", "title"],
  "Root keys in exported JSON must be alphabetically sorted",
);

// Test 16: Draft Divergence and Upstream Conflict Evaluation
mockStore.clear();

const repoDoc = {
  slug: "the-wanderer",
  title: "The Wanderer",
  sentences: [
    {
      id: "s1",
      words: [
        {
          id: "w1",
          originalWord: "Oft",
          analysis: { lemma: "oft", partOfSpeech: "noun" },
        },
      ],
    },
  ],
};

// 16a. Unedited draft written with same content
const repoHash = computeDocumentHash(repoDoc);
writeDraft("the-wanderer", repoDoc, { baseHash: repoHash });
const cleanStatus = getDraftDivergenceStatus("the-wanderer", repoDoc);
assert.equal(cleanStatus.isDiverged, false, "Identical draft must not be marked diverged");
assert.equal(cleanStatus.isUpstreamModified, false, "Identical draft must not report upstream conflict");

// 16b. Edited draft with baseHash matching repoHash (clean user edits)
const editedDoc = {
  ...repoDoc,
  sentences: [
    {
      id: "s1",
      words: [
        {
          id: "w1",
          originalWord: "Oft",
          analysis: { lemma: "oft", partOfSpeech: "adverb" },
        },
      ],
    },
  ],
};
writeDraft("the-wanderer", editedDoc, { baseHash: repoHash });
const editedStatus = getDraftDivergenceStatus("the-wanderer", repoDoc);
assert.equal(editedStatus.isDiverged, true, "Edited draft must be marked diverged");
assert.equal(
  editedStatus.isUpstreamModified,
  false,
  "Draft with baseHash matching current repo must NOT report upstream conflict",
);

const diffs = findDocumentDifferences(editedDoc, repoDoc);
assert.equal(diffs.length, 1, "Exactly one difference should be detected");
assert.equal(
  diffs[0].path,
  "sentences[0].words[0].analysis.partOfSpeech",
  "Path of difference must point to modified partOfSpeech",
);

// 16c. Upstream modified while user was working on draft
const upstreamModifiedDoc = {
  ...repoDoc,
  title: "The Wanderer (Revised Edition)",
};
const upstreamStatus = getDraftDivergenceStatus("the-wanderer", upstreamModifiedDoc);
assert.equal(upstreamStatus.isDiverged, true, "Draft must be marked diverged");
assert.equal(
  upstreamStatus.isUpstreamModified,
  true,
  "Draft created against old repo edition must report upstream conflict when repo changes",
);

// 16d. Author / Historical Author metadata edits
const authorEditedDoc = {
  ...repoDoc,
  author: "Jane Doe",
  historicalAuthor: "Anonymous Poet",
};
writeDraft("the-wanderer", authorEditedDoc, { baseHash: repoHash });
const authorStatus = getDraftDivergenceStatus("the-wanderer", repoDoc);
assert.equal(authorStatus.isDiverged, true, "Author/metadata edits must mark draft diverged");
assert.equal(
  authorStatus.isUpstreamModified,
  false,
  "Author edits against baseline must not report upstream conflict",
);
const metaDiffs = findDocumentDifferences(authorEditedDoc, repoDoc);
assert.equal(metaDiffs.length, 2, "Author and historicalAuthor must both be detected as differences");

// 16e. Raw token (originalWord / trailingPunctuation) edits
const rawTokenEditedDoc = {
  ...repoDoc,
  sentences: [
    {
      id: "s1",
      words: [
        {
          id: "w1",
          originalWord: "Oftt",
          trailingPunctuation: ",",
          analysis: { lemma: "oft", partOfSpeech: "noun" },
        },
      ],
    },
  ],
};
writeDraft("the-wanderer", rawTokenEditedDoc, { baseHash: repoHash });
const rawTokenStatus = getDraftDivergenceStatus("the-wanderer", repoDoc);
assert.equal(rawTokenStatus.isDiverged, true, "Raw token edits must mark draft diverged");
assert.equal(
  rawTokenStatus.isUpstreamModified,
  false,
  "Raw token edits against baseline must not report upstream conflict",
);
const rawTokenDiffs = findDocumentDifferences(rawTokenEditedDoc, repoDoc);
assert.ok(
  rawTokenDiffs.some((d) => d.path.includes("originalWord")),
  "originalWord must be detected in findDocumentDifferences",
);
assert.ok(
  rawTokenDiffs.some((d) => d.path.includes("trailingPunctuation")),
  "trailingPunctuation must be detected in findDocumentDifferences",
);

// 16f. DraftDiffModal diff generation verification
const modalMetaDiffs = computeDraftDiffs(repoDoc, authorEditedDoc);
assert.ok(modalMetaDiffs.length >= 2, "DraftDiffModal must detect author and historicalAuthor diff items");
assert.ok(
  modalMetaDiffs.some((d) => d.id === "meta-author"),
  "DraftDiffModal must produce meta-author diff item",
);
assert.ok(
  modalMetaDiffs.some((d) => d.id === "meta-historical-author"),
  "DraftDiffModal must produce meta-historical-author diff item",
);

const modalRawDiffs = computeDraftDiffs(repoDoc, rawTokenEditedDoc);
assert.ok(modalRawDiffs.length >= 1, "DraftDiffModal must detect raw token changes");
assert.ok(
  modalRawDiffs.some((d) => d.type === "word_raw"),
  "DraftDiffModal must produce word_raw diff item with repo and draft values",
);

// Test 17: End-to-end The Wanderer details and raw token persistence
mockStore.clear();
const wandererDoc = getBuiltInDocument("the-wanderer");
assert.ok(wandererDoc, "The Wanderer must exist in built-in corpus");
const wandererBaseHash = computeDocumentHash(wandererDoc);

// Step 1: User loads editor and edits author details
const editorState = textDocumentToEditorDoc(wandererDoc);
editorState.author = "Jane Doe";
editorState.historicalAuthor = "Cynewulf";
const editedTextDoc = editorDocToTextDocument(editorState);
assert.equal(editedTextDoc.author, "Jane Doe", "Author must be preserved in serialized document");
assert.equal(editedTextDoc.historicalAuthor, "Cynewulf", "Historical author must be preserved in serialized document");
assert.equal(editedTextDoc.editor, wandererDoc.editor, "Editor credit must not follow an author edit");
assert.ok(wandererDoc.reviewNote, "The Wanderer must carry its AI warning as a review note");
assert.equal(
  sanitizeDraftForTinaMutation(editedTextDoc).reviewNote,
  wandererDoc.reviewNote,
  "Review note must survive the editor and the commit",
);
for (const { slug, author, editor } of BUILT_IN_CORPUS) {
  assert.ok(!/WARNING/.test(`${author}${editor}`), `${slug} must not store the AI warning as a credit`);
}
assert.equal(getBuiltInMetadata("ohthere").aiGlossed, false, "Ohthere must cite its human glosser");
assert.equal(getBuiltInMetadata("the-wanderer").aiGlossed, true, "AI-glossed texts must credit no person");

// Save draft (simulating immediate modal save or autosave flush)
writeDraft("the-wanderer", editedTextDoc, { baseHash: wandererBaseHash });

// Step 2: User navigates away to home page and inspects diffs
const storedWandererDraft = readDraft("the-wanderer");
assert.ok(storedWandererDraft, "Draft must persist in storage");
const wandererDiffs = computeDraftDiffs(wandererDoc, storedWandererDraft.doc);
assert.ok(wandererDiffs.length >= 2, "DraftDiffModal on home page must show at least 2 differences");
assert.ok(
  wandererDiffs.some((d) => d.label.includes("Author")),
  "DraftDiffModal must display Author diff item",
);
assert.ok(
  wandererDiffs.some((d) => d.label.includes("Historical Author")),
  "DraftDiffModal must display Historical Author diff item",
);

// Step 3: User navigates back to editor
const reloadedEditorState = textDocumentToEditorDoc(storedWandererDraft.doc);
assert.equal(reloadedEditorState.author, "Jane Doe", "Author must survive route transitions");
assert.equal(reloadedEditorState.historicalAuthor, "Cynewulf", "Historical author must survive route transitions");

// Step 4: User edits raw token in Token Inspector
// Simulate handleSourceFormChange on first token: "Oft" -> "Oftt,"
const targetToken = reloadedEditorState.sentences[0].tokens[0];
const punct = "," ;
const cleanWord = "Oftt";
targetToken.sourceForm = "Oftt,";
targetToken.trailingPunctuation = punct;
targetToken.morphemes = [{ ...targetToken.morphemes[0], form: cleanWord }];

const rawEditedTextDoc = editorDocToTextDocument(reloadedEditorState);
assert.equal(rawEditedTextDoc.sentences[0].words[0].originalWord, "Oftt", "originalWord must update from clean word");
assert.equal(rawEditedTextDoc.sentences[0].words[0].trailingPunctuation, ",", "trailingPunctuation must update from sourceForm punct");

writeDraft("the-wanderer", rawEditedTextDoc, { baseHash: wandererBaseHash });
const reloadedStored = readDraft("the-wanderer");
const rawModalDiffs = computeDraftDiffs(wandererDoc, reloadedStored.doc);
assert.ok(
  rawModalDiffs.some((d) => d.type === "word_raw"),
  "DraftDiffModal must display raw token changes after editing source form",
);

// Test 18: Texts without a date open cleanly and a first edit is not an upstream conflict
mockStore.clear();
const undatedSourceDoc = getBuiltInDocument("caedmon-hymn");
assert.ok(undatedSourceDoc && !undatedSourceDoc.date, "Cædmon's Hymn fixture must have no date field");
// Older saves wrote " · undefined" into source when the date was missing.
const undatedRepoDoc = { ...undatedSourceDoc, source: `${undatedSourceDoc.source} · undefined` };
const undatedEditor = textDocumentToEditorDoc(undatedRepoDoc);
assert.equal(undatedEditor.date, "", "A literal 'undefined' in source must not become the date");
assert.equal(
  computeDocumentHash(editorDocToTextDocument(undatedEditor)),
  computeDocumentHash(undatedRepoDoc),
  "Opening an undated text in the editor must not change its hash",
);
assert.equal(formatAttribution("Tyler Lemon", undefined), "Tyler Lemon", "Attribution must skip a missing date");
assert.equal(formatAttribution("Tyler Lemon", "undefined"), "Tyler Lemon", "Attribution must skip a literal 'undefined'");
assert.equal(formatAttribution("Tyler Lemon", "2026"), "Tyler Lemon · 2026");
undatedEditor.sentences[0].freeTranslation = "Now we must praise the guardian of heaven";
writeDraft("caedmon-hymn", editorDocToTextDocument(undatedEditor), { baseHash: computeDocumentHash(undatedRepoDoc) });
const firstEditStatus = getDraftDivergenceStatus("caedmon-hymn", undatedRepoDoc);
assert.equal(firstEditStatus.isDiverged, true, "A first local edit must count as diverged");
assert.equal(firstEditStatus.isUpstreamModified, false, "A first local edit must not report an upstream conflict");

// Clean up
mockStore.clear();
delete global.window;

console.log("✓ All unified commit pipeline, modern storage, quota & reactive event unit tests passed successfully!");
