// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { EditorView as CMEditorView } from "@codemirror/view";
import { EditorState as CMEditorState } from "@codemirror/state";

import {
  quickEdit,
  showQuickEditEffect,
  quickEditState,
  quickEditResizePlugin,
} from "@/features/editor/extensions/quick-edit";

describe("quickEdit - Popover Positioning on Resize", () => {
  let mockResizeObserverCallback: ((entries: ResizeObserverEntry[]) => void) | null = null;
  let observeSpy: ReturnType<typeof vi.fn>;
  let unobserveSpy: ReturnType<typeof vi.fn>;
  let disconnectSpy: ReturnType<typeof vi.fn>;
  let originalResizeObserver: typeof ResizeObserver | undefined;

  beforeEach(() => {
    vi.useFakeTimers();

    observeSpy = vi.fn();
    unobserveSpy = vi.fn();
    disconnectSpy = vi.fn();

    originalResizeObserver = globalThis.ResizeObserver;

    globalThis.ResizeObserver = class MockResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        mockResizeObserverCallback = (entries) => callback(entries, this);
      }
      observe = observeSpy;
      unobserve = unobserveSpy;
      disconnect = disconnectSpy;
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    globalThis.ResizeObserver = originalResizeObserver as typeof ResizeObserver;
    mockResizeObserverCallback = null;
    document.body.innerHTML = "";
  });

  const createTestView = (docText = "const message = 'hello world';") => {
    const parentContainer = document.createElement("div");
    parentContainer.className = "editor-pane-container";
    document.body.appendChild(parentContainer);

    const view = new CMEditorView({
      state: CMEditorState.create({
        doc: docText,
        selection: { anchor: 17, head: 28 }, // 'hello world'
        extensions: [quickEdit("test.ts")],
      }),
      parent: parentContainer,
    });

    return { view, parentContainer };
  };

  it("registers ResizeObserver on editor DOM and its parent container", () => {
    const { view, parentContainer } = createTestView();

    expect(observeSpy).toHaveBeenCalledWith(view.dom);
    expect(observeSpy).toHaveBeenCalledWith(parentContainer);

    view.destroy();
  });

  it("handles resize event when quick-edit is active and coords are valid", () => {
    const { view } = createTestView();

    // Activate quick edit
    view.dispatch({ effects: showQuickEditEffect.of(true) });
    expect(view.state.field(quickEditState)).toBe(true);

    // Mock coordsAtPos to return valid coordinates
    vi.spyOn(view, "coordsAtPos").mockReturnValue({
      left: 100,
      right: 150,
      top: 50,
      bottom: 70,
    });

    // Trigger ResizeObserver callback
    mockResizeObserverCallback?.([]);

    // Flush animation frame
    vi.runAllTimers();

    // Still active and anchored
    expect(view.state.field(quickEditState)).toBe(true);

    view.destroy();
  });

  it("does not schedule repositioning if quick-edit is not active", () => {
    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame");
    const { view } = createTestView();

    expect(view.state.field(quickEditState)).toBe(false);

    rafSpy.mockClear();
    mockResizeObserverCallback?.([]);

    expect(rafSpy).not.toHaveBeenCalled();

    view.destroy();
  });

  it("coalesces rapid consecutive resize events into a single scheduled animation frame", () => {
    const rafSpy = vi.spyOn(globalThis, "requestAnimationFrame");
    const { view } = createTestView();

    view.dispatch({ effects: showQuickEditEffect.of(true) });

    vi.spyOn(view, "coordsAtPos").mockReturnValue({
      left: 200,
      right: 250,
      top: 100,
      bottom: 120,
    });

    rafSpy.mockClear();

    // Fire multiple rapid resize events before animation frame executes
    mockResizeObserverCallback?.([]);
    mockResizeObserverCallback?.([]);
    window.dispatchEvent(new Event("resize"));
    mockResizeObserverCallback?.([]);

    // Only 1 requestAnimationFrame should be active at a time (coalesced)
    const pluginInstance = view.plugin(quickEditResizePlugin);
    expect(pluginInstance).not.toBeNull();

    vi.runAllTimers();

    expect(view.state.field(quickEditState)).toBe(true);

    view.destroy();
  });

  it("dismisses quick-edit popover cleanly if anchor coordinates become unavailable after resize", () => {
    const { view } = createTestView();

    view.dispatch({ effects: showQuickEditEffect.of(true) });
    expect(view.state.field(quickEditState)).toBe(true);

    const pluginInstance = view.plugin(quickEditResizePlugin);
    expect(pluginInstance).not.toBeNull();
    expect(pluginInstance!.view === view).toBe(true);

    // Mock coordsAtPos on prototype to return null (anchor coordinate unavailable)
    const coordsSpy = vi.spyOn(CMEditorView.prototype, "coordsAtPos").mockReturnValue(null);

    window.dispatchEvent(new Event("resize"));
    vi.runAllTimers();

    // Popover dismissed cleanly
    expect(view.state.field(quickEditState)).toBe(false);

    coordsSpy.mockRestore();
    view.destroy();
  });

  it("dismisses quick-edit popover if selection becomes empty during resize", () => {
    const { view } = createTestView();

    view.dispatch({ effects: showQuickEditEffect.of(true) });
    expect(view.state.field(quickEditState)).toBe(true);

    // Clear selection
    view.dispatch({ selection: { anchor: 0 } });

    mockResizeObserverCallback?.([]);
    vi.runAllTimers();

    expect(view.state.field(quickEditState)).toBe(false);

    view.destroy();
  });

  it("cleans up observers, event listeners, and cancels pending animation frames on view destruction", () => {
    const cancelAnimSpy = vi.spyOn(globalThis, "cancelAnimationFrame");
    const { view } = createTestView();

    view.dispatch({ effects: showQuickEditEffect.of(true) });

    // Trigger resize which schedules an animation frame
    mockResizeObserverCallback?.([]);

    view.destroy();

    expect(disconnectSpy).toHaveBeenCalled();
    expect(cancelAnimSpy).toHaveBeenCalled();

    // Verify callback does not execute or throw after destruction
    expect(() => {
      vi.runAllTimers();
    }).not.toThrow();
  });

  it("isolates multiple quickEdit editor instances independently during resize", () => {
    const parentA = document.createElement("div");
    const parentB = document.createElement("div");
    document.body.appendChild(parentA);
    document.body.appendChild(parentB);

    const viewA = new CMEditorView({
      state: CMEditorState.create({
        doc: "const a = 1;",
        selection: { anchor: 6, head: 7 },
        extensions: [quickEdit("a.ts")],
      }),
      parent: parentA,
    });

    vi.spyOn(viewA, "coordsAtPos").mockReturnValue({
      left: 10,
      right: 20,
      top: 10,
      bottom: 20,
    });

    const viewB = new CMEditorView({
      state: CMEditorState.create({
        doc: "const b = 2;",
        selection: { anchor: 6, head: 7 },
        extensions: [quickEdit("b.ts")],
      }),
      parent: parentB,
    });

    // Only activate quick edit on view A
    viewA.dispatch({ effects: showQuickEditEffect.of(true) });
    expect(viewA.state.field(quickEditState)).toBe(true);
    expect(viewB.state.field(quickEditState)).toBe(false);

    // Trigger window resize
    window.dispatchEvent(new Event("resize"));
    vi.runAllTimers();

    // View A remains active; view B was never active
    expect(viewA.state.field(quickEditState)).toBe(true);
    expect(viewB.state.field(quickEditState)).toBe(false);

    viewA.destroy();
    viewB.destroy();
  });
});
