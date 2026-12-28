import { hoverTooltip } from "@codemirror/view";
import { createRoot } from "react-dom/client";
import { NodeIcon } from "@/components/NodeIcon";
import { renderMarkdown } from "@/lib/miniMarkdown";
import { t } from "@/lib/i18n";
import { reveal } from "@/components/notebook/reveal";
import { wikiAt } from "@/components/notebook/livePreview";

const EXCERPT = 420;

function Card({ node, title }) {
  if (!node) return <p className="cm-md-card-hint">{t("notebook.missing", { title })}</p>;
  const text = (node.description || "").trim();
  return (
    <>
      <div className="cm-md-card-head">
        <span className="cm-md-card-icon" style={{ background: node.nodeType?.color || "#64748b" }}>
          <NodeIcon name={node.nodeType?.icon} className="w-3 h-3 text-white" />
        </span>
        <b>{node.title}</b>
        <span className="cm-md-card-type">{node.nodeType?.label}</span>
      </div>
      {text ? (
        <div className="sw-md sw-md-compact cm-md-card-text">
          {renderMarkdown(text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text)}
        </div>
      ) : <p className="cm-md-card-hint">{t("common.noDescription")}</p>}
    </>
  );
}

/** Навели на [[ссылку]] — видно, кто это, не уходя из текста. */
export const linkCard = (ctx) => hoverTooltip((view, pos) => {
  if (view.state.field(reveal).held) return null;
  const hit = wikiAt(view.state, pos);
  if (!hit) return null;
  return {
    pos: hit.from,
    end: hit.to,
    above: true,
    create() {
      const dom = document.createElement("div");
      dom.className = "cm-md-card";
      dom.dataset.testid = "md-link-card";
      const root = createRoot(dom);
      root.render(<Card node={ctx.current.peek(hit.title)} title={hit.title} />);
      return { dom, offset: { x: 0, y: 6 }, destroy: () => setTimeout(() => root.unmount()) };
    },
  };
}, { hoverTime: 350 });
