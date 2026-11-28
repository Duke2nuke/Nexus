// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  PromptInput,
  PromptInputAttachmentButton,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
  PromptInputVoiceButton,
  type PromptInputMessage,
} from "@/components/ai-elements/prompt-input";

const renderComposer = (
  onSubmit: (message: PromptInputMessage) => void | Promise<void>,
) =>
  render(
    <PromptInput onSubmit={onSubmit}>
      <PromptInputBody>
        <PromptInputTextarea name="message" aria-label="Message" />
      </PromptInputBody>
      <PromptInputFooter>
        <PromptInputTools>
          <PromptInputAttachmentButton />
          <PromptInputVoiceButton onTranscript={() => undefined} />
        </PromptInputTools>
        <PromptInputSubmit />
      </PromptInputFooter>
    </PromptInput>,
  );

describe("conversation prompt composer", () => {
  it("submits an empty draft without breaking the form", async () => {
    const onSubmit = vi.fn();
    renderComposer(onSubmit);

    const textarea = screen.getByRole("textbox", { name: "Message" });
    fireEvent.submit(textarea.closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].text).toBe("");
  });

  it("preserves and submits multiline text", async () => {
    const onSubmit = vi.fn();
    renderComposer(onSubmit);
    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, {
      target: { value: "First line\nSecond line\nThird line" },
    });
    fireEvent.submit(textarea.closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].text).toBe(
      "First line\nSecond line\nThird line",
    );
  });

  it("locks the submit action while an async request is pending", async () => {
    let resolveSubmit!: () => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    renderComposer(onSubmit);
    const textarea = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(textarea, { target: { value: "Send once" } });

    fireEvent.submit(textarea.closest("form")!);
    fireEvent.submit(textarea.closest("form")!);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sendingButton = screen.getByRole("button", {
      name: "Sending message",
    }) as HTMLButtonElement;
    expect(sendingButton.disabled).toBe(true);

    resolveSubmit();
    await waitFor(() => {
      const sendButton = screen.getByRole("button", {
        name: "Send message",
      }) as HTMLButtonElement;
      expect(sendButton.disabled).toBe(false);
    });
  });

  it("keeps attachment and voice controls distinctly labeled", () => {
    renderComposer(vi.fn());

    expect(screen.getByRole("button", { name: "Attach files" })).toBeTruthy();
    const voiceButton = screen.getByRole("button", {
      name: "Voice input unavailable",
    }) as HTMLButtonElement;
    expect(voiceButton.disabled).toBe(true);
  });

  it("uses browser speech recognition and inserts its transcript", () => {
    let recognitionInstance: MockSpeechRecognition | undefined;
    class MockSpeechRecognition {
      constructor() {
        recognitionInstance = this;
      }
      lang = "";
      interimResults = false;
      onresult:
        | ((event: {
            results: ArrayLike<ArrayLike<{ transcript: string }>>;
          }) => void)
        | null = null;
      onerror: (() => void) | null = null;
      onend: (() => void) | null = null;
      start = vi.fn();
      stop = vi.fn();
    }

    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: MockSpeechRecognition,
    });
    const onTranscript = vi.fn();
    render(<PromptInputVoiceButton onTranscript={onTranscript} />);

    const voiceButton = screen.getByRole("button", {
      name: "Start voice input",
    });
    fireEvent.click(voiceButton);

    expect(recognitionInstance?.start).toHaveBeenCalledTimes(1);
    expect(voiceButton.getAttribute("aria-pressed")).toBe("true");

    recognitionInstance?.onresult?.({
      results: [[{ transcript: "recognized words" }]],
    });
    expect(onTranscript).toHaveBeenCalledWith("recognized words");

    fireEvent.click(screen.getByRole("button", { name: "Stop voice input" }));
    expect(recognitionInstance?.stop).toHaveBeenCalledTimes(1);
  });

  it("preserves Enter and Shift+Enter keyboard behavior", async () => {
    const onSubmit = vi.fn();
    renderComposer(onSubmit);
    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.change(textarea, { target: { value: "Keyboard submission" } });
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(textarea, { key: "Enter" });
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].text).toBe("Keyboard submission");
  });

  it("exposes an accessible cancel action while a request is streaming", () => {
    const onStop = vi.fn();
    render(<PromptInputSubmit status="streaming" onStop={onStop} />);

    const cancelButton = screen.getByRole("button", { name: "Cancel request" });
    expect((cancelButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(cancelButton);
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
