import type { Widget } from "../../../shared/pack";
import { Chat } from "../screens/Chat";
import { Approvals } from "./Approvals";
import { Browser } from "./Browser";
import { Custom } from "./Custom";
import { Terminals } from "./Terminals";
import { registry } from "./registry";

export function WidgetView({ widget, packId, onOpenChat }: { widget: Widget; packId: string; onOpenChat: () => void }) {
  switch (widget.type) {
    case "chat":
      return <Chat />;
    case "markdown":
    case "table":
    case "metric":
    case "chart":
    case "files": {
      const C = registry[widget.type] as React.FC<{ widget: Widget }>;
      return <C widget={widget} />;
    }
    case "custom":
      return <Custom widget={widget} packId={packId} onOpenChat={onOpenChat} />;
    case "browser":
      return <Browser widget={widget} />;
    case "terminal":
      return <Terminals widget={widget} packId={packId} />;
    case "approvals":
      return <Approvals />;
  }
}
