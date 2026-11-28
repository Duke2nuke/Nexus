import { Extension } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";

interface LanguageConfig {
  label: string;
  createExtension: () => Extension;
}

const getLanguageConfig = (filename: string): LanguageConfig | undefined => {
  const ext = filename.split(".").pop()?.toLowerCase();

  switch (ext) {
    case "js":
      return { label: "JavaScript", createExtension: () => javascript() };
    case "jsx":
      return { label: "JavaScript", createExtension: () => javascript({ jsx: true }) };
    case "ts":
      return { label: "TypeScript", createExtension: () => javascript({ typescript: true }) };
    case "tsx":
      return {
        label: "TypeScript",
        createExtension: () => javascript({ typescript: true, jsx: true }),
      };
    case "html":
      return { label: "HTML", createExtension: () => html() };
    case "css":
      return { label: "CSS", createExtension: () => css() };
    case "json":
      return { label: "JSON", createExtension: () => json() };
    case "md":
    case "mdx":
      return { label: "Markdown", createExtension: () => markdown() };
    case "py":
      return { label: "Python", createExtension: () => python() };
    default:
      return undefined;
  }
};

/** Returns the display name for the same language mapping used by CodeMirror. */
export const getLanguageName = (filename: string): string =>
  getLanguageConfig(filename)?.label ?? "Plain Text";

/** Resolves the CodeMirror extension for a filename. */
export const getLanguageExtension = (filename: string): Extension =>
  getLanguageConfig(filename)?.createExtension() ?? [];
