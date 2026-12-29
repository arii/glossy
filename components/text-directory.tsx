"use client";

import { useState, useEffect, useCallback, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Trash2,
  BookOpen,
  Edit3,
  Info,
  MoreVertical,
  GitCommit,
  AlertTriangle,
} from "lucide-react";
import { AttributionModal, type AttributionConfig } from "./attribution-modal";
import { DraftDiffModal } from "./draft-diff-modal";
import {
  listLocalDrafts,
  deleteLocalDraft,
  readDraft,
  getDraftDivergenceStatus,
} from "../lib/local-drafts";
import { isBuiltInSlug, getBuiltInMetadata, getBuiltInDocument } from "../lib/corpus-registry";
import { renderFormattedInlineText } from "./inline-markdown";

import type { TextDocument } from "../lib/types";

export type TextChoice = {
  slug: string;
  title: string;
  kind: "manuscript" | "text";
  author?: string;
  editor?: string;
  shelfmark?: string;
  dialect?: string;
  historicalDate?: string;
  sourceEdition?: string;
  source?: string;
  witness?: string;
  sentenceCount?: number;
  tokenCount?: number;
  status?: string;
  isLocalOnly?: boolean;
  hasLocalDraft?: boolean;
  isDiverged?: boolean;
  isUpstreamModified?: boolean;
  fullDoc?: TextDocument;
};

export function TextDirectory({
  initialChoices,
  attributionConfig,
}: {
  initialChoices: TextChoice[];
  attributionConfig?: AttributionConfig;
}) {
  const [choices, setChoices] = useState<TextChoice[]>(initialChoices);
  const [activeModalChoice, setActiveModalChoice] = useState<TextChoice | null>(null);
  const [diffChoice, setDiffChoice] = useState<TextChoice | null>(null);
  const [openMenuSlug, setOpenMenuSlug] = useState<string | null>(null);

  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const navigate = useCallback((url: string) => {
    startTransition(() => {
      router.push(url);
    });
  }, [router]);

  const reloadCorpus = useCallback(() => {
    if (typeof window === "undefined") return;

    try {
      const drafts = listLocalDrafts();
      const customChoices: TextChoice[] = [];
      const localSlugsWithEdits = new Set<string>();

      for (const envelope of drafts) {
        const doc = envelope.doc;
        const slug = doc.slug || doc.textId;
        const existsInInitial = initialChoices.some(
          (c) => c.slug === slug || (doc.textId && c.slug === doc.textId)
        );

        if (existsInInitial) {
          localSlugsWithEdits.add(slug);
          if (doc.textId) localSlugsWithEdits.add(doc.textId);
        } else {
          const meta = getBuiltInMetadata(slug);
          const sCount =
            (doc.sentences && doc.sentences.length > 0 ? doc.sentences.length : undefined) ??
            meta?.sentenceCount;
          const tCount =
            (doc.sentences && doc.sentences.length > 0
              ? doc.sentences.reduce((acc, s) => acc + (s.words?.length || 0), 0)
              : undefined) ?? meta?.tokenCount;

          customChoices.push({
            slug,
            title: doc.title || meta?.title || slug,
            kind: "text",
            author: doc.author || meta?.author || "Custom Ingested Text",
            editor: doc.editor || meta?.editor,
            shelfmark: doc.shelfmark || meta?.shelfmark || meta?.witness,
            dialect: doc.dialect || meta?.dialect,
            historicalDate: doc.historicalDate || meta?.historicalDate || meta?.origDate,
            sourceEdition: doc.sourceEdition || meta?.sourceEdition,
            source: doc.source || meta?.source || "Local Browser Workspace",
            witness: doc.shelfmark || doc.source || meta?.shelfmark || meta?.witness || "Local Browser Draft",
            sentenceCount: sCount,
            tokenCount: tCount,
            status: "draft",
            isLocalOnly: true,
            hasLocalDraft: true,
          });
        }
      }

      const visibleInitial = initialChoices.map((c) => {
        const meta = getBuiltInMetadata(c.slug);
        const hasDraft = localSlugsWithEdits.has(c.slug) || localSlugsWithEdits.has(meta?.slug || "") || localSlugsWithEdits.has(meta?.textId || "");
        let isDiverged = false;
        let isUpstreamModified = false;
        let activeDoc: TextDocument | null = null;

        if (hasDraft) {
          const status = getDraftDivergenceStatus(c.slug);
          isDiverged = status.isDiverged;
          isUpstreamModified = status.isUpstreamModified;
          activeDoc = status.draftDoc || readDraft(c.slug)?.doc || null;
        }

        return {
          ...c,
          title: activeDoc?.title || c.title,
          author: activeDoc?.author || activeDoc?.historicalAuthor || activeDoc?.glossedBy || c.author || meta?.author,
          editor: activeDoc?.editor || c.editor || meta?.editor,
          shelfmark: activeDoc?.shelfmark || c.shelfmark || meta?.shelfmark || meta?.witness,
          dialect: activeDoc?.dialect || c.dialect || meta?.dialect,
          historicalDate: activeDoc?.historicalDate || c.historicalDate || meta?.historicalDate || meta?.origDate,
          sourceEdition: activeDoc?.sourceEdition || c.sourceEdition || meta?.sourceEdition,
          witness: activeDoc?.shelfmark || activeDoc?.source || c.shelfmark || c.witness || meta?.shelfmark || meta?.witness || c.source,
          hasLocalDraft: hasDraft,
          isDiverged,
          isUpstreamModified,
        };
      });

      setChoices([...customChoices, ...visibleInitial]);
    } catch {
      // Ignore localStorage read errors
    }
  }, [initialChoices]);

  useEffect(() => {
    reloadCorpus();

    const handleUpdate = () => {
      reloadCorpus();
    };

    window.addEventListener("glossy:drafts-updated", handleUpdate);
    window.addEventListener("storage", handleUpdate);
    return () => {
      window.removeEventListener("glossy:drafts-updated", handleUpdate);
      window.removeEventListener("storage", handleUpdate);
    };
  }, [reloadCorpus]);

  // Close context menu on outside click
  useEffect(() => {
    const handleOutsideClick = () => setOpenMenuSlug(null);
    window.addEventListener("click", handleOutsideClick);
    return () => window.removeEventListener("click", handleOutsideClick);
  }, []);

  const handleDelete = (choice: TextChoice) => {
    if (choice.isLocalOnly) {
      if (isBuiltInSlug(choice.slug)) {
        return;
      }
      deleteLocalDraft(choice.slug);
      setChoices((prev) => prev.filter((item) => item.slug !== choice.slug));
      reloadCorpus();
    } else if (choice.hasLocalDraft) {
      deleteLocalDraft(choice.slug);
      setChoices((prev) =>
        prev.map((item) =>
          item.slug === choice.slug ? { ...item, hasLocalDraft: false } : item
        )
      );
      reloadCorpus();
    }
  };

  return (
    <div id="corpus-directory" className="corpus-directory-container" style={{ marginTop: "3.5rem" }}>
      {/* Section Header */}
      <div style={{ marginBottom: "1.25rem" }}>
        <h2 className="font-serif text-xl md:text-2xl font-medium text-stone-900 tracking-tight mb-4">
          Old English Corpus &amp; Editions
        </h2>
      </div>

      {/* Grid of Texts */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 18rem), 1fr))",
          gap: "1.25rem",
        }}
      >
        {choices.map((choice) => {
          const isMenuOpen = openMenuSlug === choice.slug;
          const meta = getBuiltInMetadata(choice.slug);
          const displayAuthor = choice.author || meta?.author || "Anonymous";
          const displayWitness = choice.witness || meta?.witness || choice.source || "";

          return (
            <div
              key={choice.slug}
              className="workspace-choice-card"
            >
              <div>
                {/* Top row: Title & Badges */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    marginBottom: "0.5rem",
                  }}
                >
                  <h3
                    style={{
                      margin: 0,
                      fontSize: "1.125rem",
                      fontFamily: "'Charis SIL', Georgia, serif",
                      fontWeight: 700,
                      lineHeight: 1.25,
                      color: "var(--ink)",
                    }}
                  >
                    {choice.title}
                  </h3>

                  {(choice.isLocalOnly || choice.hasLocalDraft) && (
                    <span
                      style={{
                        fontSize: "0.68rem",
                        fontWeight: 700,
                        padding: "0.15rem 0.45rem",
                        borderRadius: "0.25rem",
                        whiteSpace: "nowrap",
                        background: choice.isUpstreamModified
                          ? "#fef2f2"
                          : choice.isLocalOnly
                          ? "#eff6ff"
                          : "#fefce8",
                        color: choice.isUpstreamModified
                          ? "#b91c1c"
                          : choice.isLocalOnly
                          ? "#1d4ed8"
                          : "#a16207",
                        border: `1px solid ${
                          choice.isUpstreamModified
                            ? "#fca5a5"
                            : choice.isLocalOnly
                            ? "#bfdbfe"
                            : "#fef08a"
                        }`,
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.2rem",
                      }}
                      title={
                        choice.isUpstreamModified
                          ? "Repo text updated upstream after draft creation"
                          : choice.isLocalOnly
                          ? "Custom document created locally"
                          : "Unpublished local edits in browser"
                      }
                    >
                      {choice.isUpstreamModified && <AlertTriangle style={{ width: "0.65rem", height: "0.65rem" }} />}
                      {choice.isUpstreamModified
                        ? "Conflict"
                        : choice.isLocalOnly
                        ? "Local Only"
                        : "Unpublished Draft"}
                    </span>
                  )}
                </div>

                {/* Author line in bold */}
                <p
                  style={{
                    margin: "0.5rem 0 0.25rem",
                    fontSize: "0.85rem",
                    fontWeight: 700,
                    color: "var(--ink)",
                    lineHeight: 1.35,
                  }}
                >
                  {renderFormattedInlineText(displayAuthor)}
                </p>

                {/* Witness / Manuscript line */}
                {displayWitness && (
                  <p
                    style={{
                      margin: "0 0 0.65rem",
                      fontSize: "0.78rem",
                      color: "var(--muted-ink)",
                      lineHeight: 1.35,
                    }}
                  >
                    {displayWitness}
                  </p>
                )}

                {meta?.reviewNote && (
                  <p style={{ margin: "0 0 0.65rem", fontSize: "0.78rem", color: "var(--muted-ink)", lineHeight: 1.35 }}>
                    {renderFormattedInlineText(meta.reviewNote)}
                  </p>
                )}

                {/* Sentence and Token Counts if available */}
                {(choice.sentenceCount !== undefined || choice.tokenCount !== undefined) && (
                  <p
                    style={{
                      margin: "0 0 1rem",
                      fontSize: "0.74rem",
                      color: "var(--muted-ink)",
                    }}
                  >
                    {choice.sentenceCount !== undefined
                      ? `${choice.sentenceCount} sentence${choice.sentenceCount === 1 ? "" : "s"}`
                      : ""}
                    {choice.sentenceCount !== undefined && choice.tokenCount !== undefined
                      ? " · "
                      : ""}
                    {choice.tokenCount !== undefined ? `${choice.tokenCount} tokens` : ""}
                  </p>
                )}
              </div>

              {/* Action Buttons Row */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "nowrap",
                  gap: "0.35rem",
                  marginTop: "auto",
                  paddingTop: "0.75rem",
                  position: "relative",
                  width: "100%",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.35rem",
                    flexShrink: 1,
                    minWidth: 0,
                  }}
                >
                  <a
                    href={choice.isLocalOnly ? `/read?slug=${choice.slug}` : `/read/${choice.slug}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      navigate(choice.isLocalOnly ? `/read?slug=${choice.slug}` : `/read/${choice.slug}`);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "0.25rem",
                      minHeight: "40px",
                      padding: "0.4rem 0.6rem",
                      borderRadius: "0.25rem",
                      background: "var(--accent)",
                      color: "#ffffff",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      textDecoration: "none",
                      whiteSpace: "nowrap",
                      opacity: isPending ? 0.7 : 1,
                    }}
                  >
                    <BookOpen style={{ width: "0.85rem", height: "0.85rem" }} /> Read
                  </a>

                  <a
                    href={choice.isLocalOnly ? `/edit?slug=${choice.slug}` : `/edit/${choice.slug}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      navigate(choice.isLocalOnly ? `/edit?slug=${choice.slug}` : `/edit/${choice.slug}`);
                    }}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "0.25rem",
                      minHeight: "40px",
                      padding: "0.4rem 0.6rem",
                      borderRadius: "0.25rem",
                      background: "#ffffff",
                      border: "1px solid var(--rule)",
                      color: "var(--ink)",
                      fontSize: "0.82rem",
                      fontWeight: 600,
                      textDecoration: "none",
                      whiteSpace: "nowrap",
                      opacity: isPending ? 0.7 : 1,
                    }}
                  >
                    <Edit3 style={{ width: "0.85rem", height: "0.85rem" }} /> Edit
                  </a>

                </div>

                {/* 3-dot context menu */}
                <div style={{ marginLeft: "auto", position: "relative", flexShrink: 0 }}>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuSlug(isMenuOpen ? null : choice.slug);
                    }}
                    style={{
                      background: "#ffffff",
                      border: "1px solid var(--rule)",
                      borderRadius: "0.25rem",
                      color: "var(--muted-ink)",
                      cursor: "pointer",
                      minHeight: "44px",
                      minWidth: "44px",
                      padding: "0.5rem",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                    title="More actions"
                  >
                    <MoreVertical style={{ width: "0.95rem", height: "0.95rem" }} />
                  </button>

                  {isMenuOpen && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        position: "absolute",
                        right: 0,
                        bottom: "100%",
                        marginBottom: "0.35rem",
                        background: "#ffffff",
                        border: "1px solid var(--rule)",
                        borderRadius: "0.35rem",
                        boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
                        zIndex: 100,
                        minWidth: "11rem",
                        padding: "0.25rem 0",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveModalChoice(choice);
                          setOpenMenuSlug(null);
                        }}
                        style={{
                          width: "100%",
                          textAlign: "left",
                          minHeight: "44px",
                          padding: "0.5rem 0.85rem",
                          fontSize: "0.82rem",
                          background: "transparent",
                          border: "none",
                          color: "var(--ink)",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          gap: "0.4rem",
                        }}
                      >
                        <Info style={{ width: "0.85rem", height: "0.85rem" }} /> Scholarly Citation
                      </button>

                      {(choice.isLocalOnly || choice.hasLocalDraft) && (
                        <button
                          type="button"
                          onClick={() => {
                            setDiffChoice(choice);
                            setOpenMenuSlug(null);
                          }}
                          style={{
                            width: "100%",
                            textAlign: "left",
                            minHeight: "44px",
                            padding: "0.5rem 0.85rem",
                            fontSize: "0.82rem",
                            background: "transparent",
                            border: "none",
                            color: "var(--ink)",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            gap: "0.4rem",
                          }}
                        >
                          <GitCommit style={{ width: "0.85rem", height: "0.85rem" }} /> Inspect Diff
                        </button>
                      )}

                      {(choice.isLocalOnly || choice.hasLocalDraft) && (
                        <button
                          type="button"
                          onClick={() => {
                            handleDelete(choice);
                            setOpenMenuSlug(null);
                          }}
                          style={{
                            width: "100%",
                            textAlign: "left",
                            minHeight: "44px",
                            padding: "0.5rem 0.85rem",
                            fontSize: "0.82rem",
                            background: "transparent",
                            border: "none",
                            color: "#b91c1c",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            gap: "0.4rem",
                          }}
                        >
                          <Trash2 style={{ width: "0.85rem", height: "0.85rem" }} />{" "}
                          {choice.isLocalOnly ? "Delete Local Draft" : "Discard Draft Changes"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Attribution Modal */}
      {activeModalChoice && (
        <AttributionModal
          isOpen={Boolean(activeModalChoice)}
          onClose={() => setActiveModalChoice(null)}
          slug={activeModalChoice.slug}
          title={activeModalChoice.title}
          author={activeModalChoice.author}
          editor={activeModalChoice.editor}
          shelfmark={activeModalChoice.shelfmark || activeModalChoice.witness}
          dialect={activeModalChoice.dialect}
          historicalDate={activeModalChoice.historicalDate}
          sourceEdition={activeModalChoice.sourceEdition}
          source={activeModalChoice.witness || activeModalChoice.source}
          config={attributionConfig}
          content={attributionConfig}
        />
      )}

      {/* Draft Diff Modal */}
      {diffChoice && (
        <DraftDiffModal
          isOpen={Boolean(diffChoice)}
          onClose={() => setDiffChoice(null)}
          slug={diffChoice.slug}
          repoDoc={(() => {
            const match = initialChoices.find((c) => c.slug === diffChoice.slug);
            if (match?.fullDoc) return match.fullDoc;
            const builtIn = getBuiltInDocument(diffChoice.slug);
            if (builtIn) return builtIn;
            if (match && Array.isArray((match as unknown as TextDocument).sentences)) return match as unknown as TextDocument;
            return null;
          })()}
          draftDoc={readDraft(diffChoice.slug)?.doc}
          updatedAt={readDraft(diffChoice.slug)?.updatedAt}
          isUpstreamModified={diffChoice.isUpstreamModified}
          onDiscard={() => handleDelete(diffChoice)}
          onOpenEditor={() => navigate(`/edit/${diffChoice.slug}`)}
        />
      )}
    </div>
  );
}
