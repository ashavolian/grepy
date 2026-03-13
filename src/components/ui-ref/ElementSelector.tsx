"use client";

import { useState, useCallback } from "react";
import { Crosshair, X, Send } from "lucide-react";

interface SelectedElement {
  tagName: string;
  cssSelector: string;
  innerText: string;
  className: string;
  id: string;
  rect: { x: number; y: number; width: number; height: number };
}

export function ElementSelector({
  deploymentUrl,
  onSelect,
  onClose,
}: {
  deploymentUrl: string;
  onSelect: (element: SelectedElement, prompt: string) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<SelectedElement | null>(null);
  const [prompt, setPrompt] = useState("");
  const [inspectMode, setInspectMode] = useState(true);

  // The overlay script to inject into the iframe via postMessage
  const INJECT_SCRIPT = `
    (function() {
      let overlay = null;
      let selected = null;

      function createOverlay() {
        overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;pointer-events:none;border:2px solid #22c55e;background:rgba(34,197,94,0.1);z-index:99999;transition:all 0.1s;';
        document.body.appendChild(overlay);
      }

      function getCssSelector(el) {
        if (el.id) return '#' + el.id;
        const parts = [];
        while (el && el.nodeType === 1) {
          let selector = el.tagName.toLowerCase();
          if (el.id) { parts.unshift('#' + el.id); break; }
          if (el.className && typeof el.className === 'string') {
            const cls = el.className.trim().split(/\\s+/).slice(0, 2).join('.');
            if (cls) selector += '.' + cls;
          }
          const parent = el.parentElement;
          if (parent) {
            const siblings = Array.from(parent.children).filter(c => c.tagName === el.tagName);
            if (siblings.length > 1) {
              selector += ':nth-child(' + (Array.from(parent.children).indexOf(el) + 1) + ')';
            }
          }
          parts.unshift(selector);
          el = parent;
          if (parts.length > 4) break;
        }
        return parts.join(' > ');
      }

      createOverlay();

      document.addEventListener('mousemove', function(e) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (el && overlay) {
          const rect = el.getBoundingClientRect();
          overlay.style.top = rect.top + 'px';
          overlay.style.left = rect.left + 'px';
          overlay.style.width = rect.width + 'px';
          overlay.style.height = rect.height + 'px';
        }
      });

      document.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        const el = document.elementFromPoint(e.clientX, e.clientY);
        if (el) {
          const rect = el.getBoundingClientRect();
          window.parent.postMessage({
            type: 'grepy-element-selected',
            element: {
              tagName: el.tagName.toLowerCase(),
              cssSelector: getCssSelector(el),
              innerText: (el.textContent || '').slice(0, 200).trim(),
              className: el.className || '',
              id: el.id || '',
              rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
            }
          }, '*');
        }
      }, true);
    })();
  `;

  // Listen for messages from the iframe
  const handleIframeLoad = useCallback(
    (iframe: HTMLIFrameElement | null) => {
      if (!iframe) return;

      const handler = (event: MessageEvent) => {
        if (event.data?.type === "grepy-element-selected") {
          setSelected(event.data.element);
          setInspectMode(false);
        }
      };

      window.addEventListener("message", handler);

      // Try to inject the script (will fail for cross-origin, that's ok)
      try {
        iframe.contentWindow?.postMessage(
          { type: "grepy-inject", script: INJECT_SCRIPT },
          "*"
        );
      } catch {
        // Cross-origin restriction - need popup approach instead
      }

      return () => window.removeEventListener("message", handler);
    },
    []
  );

  function sendReference() {
    if (selected && prompt) {
      onSelect(selected, prompt);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      {/* Toolbar */}
      <div className="flex items-center gap-3 border-b border-border px-4 py-2">
        <Crosshair className="h-4 w-4 text-primary" />
        <span className="text-sm font-medium">
          {inspectMode
            ? "Click on an element to select it"
            : "Element selected — describe what you want"}
        </span>
        <div className="flex-1" />
        <button
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Content */}
      <div className="flex flex-1 overflow-hidden">
        {/* iframe */}
        <div className="flex-1">
          <iframe
            ref={handleIframeLoad}
            src={deploymentUrl}
            className="h-full w-full border-none"
            sandbox="allow-scripts allow-same-origin"
          />
        </div>

        {/* Side panel - element info + prompt */}
        {selected && (
          <div className="w-80 border-l border-border p-4 space-y-4 overflow-y-auto">
            <div>
              <h4 className="text-sm font-medium mb-2">Selected Element</h4>
              <div className="space-y-2 text-xs">
                <div>
                  <span className="text-muted-foreground">Tag: </span>
                  <code className="bg-muted px-1 py-0.5 rounded">
                    {selected.tagName}
                  </code>
                </div>
                <div>
                  <span className="text-muted-foreground">Selector: </span>
                  <code className="bg-muted px-1 py-0.5 rounded text-[10px] break-all">
                    {selected.cssSelector}
                  </code>
                </div>
                {selected.id && (
                  <div>
                    <span className="text-muted-foreground">ID: </span>
                    <code className="bg-muted px-1 py-0.5 rounded">
                      {selected.id}
                    </code>
                  </div>
                )}
                {selected.innerText && (
                  <div>
                    <span className="text-muted-foreground">Text: </span>
                    <span className="text-foreground">
                      {selected.innerText.slice(0, 100)}
                      {selected.innerText.length > 100 ? "..." : ""}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium mb-1.5">
                What should the agent do?
              </label>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g. Make this button larger and change its color to blue"
                rows={4}
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring resize-none"
              />
            </div>

            <button
              onClick={sendReference}
              disabled={!prompt.trim()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition-colors"
            >
              <Send className="h-3.5 w-3.5" />
              Send to chat
            </button>

            <button
              onClick={() => {
                setSelected(null);
                setInspectMode(true);
              }}
              className="w-full text-sm text-muted-foreground hover:text-foreground text-center"
            >
              Select a different element
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
